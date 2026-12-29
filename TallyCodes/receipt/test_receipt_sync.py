"""Runs the receipt script against a pretended app and a pretended Tally. Nothing real is touched.

    python -m unittest test_receipt_sync
"""
import copy
import re
import unittest
from unittest import mock

import receipt_sync as sync

FIRM = {"id": "F1", "firmName": "Laxmi & Co", "shortName": "LNKI", "tallyPortNo": "9004"}
LEDGERS = ["HDFC Bank", "TDS Receivable", "Alpha & Sons", "Beta Ltd", "Shortage"]


def line(**more):
    base = {"id": 7, "firmId": "F1", "date": "2026-12-28", "amount": 980, "reference": "HDFCN52026122812345", "narration": "NEFT CR", "type": "NEFT", "status": "Pending", "postAnyway": False,
            "bankName": "HDFC", "bankLedger": "hdfc bank", "tdsLedger": "TDS Receivable",
            "receipts": [{"id": "r1", "receiptNo": "RCT-1", "mode": "NEFT", "reference": "HDFCN52026122812345", "customer": {"name": "Alpha", "tallyLedgerName": "Alpha & Sons"}, "tdsAmount": 20, "netAmount": 980, "narration": "Alpha paid", "bills": [
                {"tallyInvNo": "LN/1", "tds": 20, "net": 480, "deductionReason": "", "creditNotes": [], "deductionWithoutCreditNote": 0}]}]}
    base.update(more)
    return base


class FakeTally:
    def __init__(self):
        self.vouchers, self.refuse, self.closed, self.posts = [], "", False, []

    def add(self, day, number, bank, amount, utr="", narration="", reference="", remote=""):
        self.vouchers.append((day, number, bank, amount, utr, narration, reference, remote))

    def __call__(self, firm, xml):
        if self.closed:
            raise sync.TallyClosed("closed")
        if "Import Data" in xml:
            self.posts.append(xml)
            if self.refuse:
                return f"<RESPONSE><CREATED>0</CREATED><ERRORS>1</ERRORS><LINEERROR>{self.refuse}</LINEERROR></RESPONSE>"
            get = lambda tag: (re.search(rf"<{tag}>(.*?)</{tag}>", xml) or [None, ""])[1]
            amount = re.search(r"<LEDGERNAME>HDFC Bank</LEDGERNAME>.*?<AMOUNT>-([\d.]+)", xml, re.S)[1]
            self.add(get("DATE"), get("VOUCHERNUMBER"), "HDFC Bank", amount, get("INSTRUMENTNUMBER"), get("NARRATION"), get("REFERENCE"), re.search(r'REMOTEID="(.*?)"', xml)[1])
            return "<RESPONSE><CREATED>1</CREATED><LASTVCHID>55</LASTVCHID></RESPONSE>"
        if "LNGRPLedgers" in xml:
            return "<ENVELOPE>" + "".join(f'<LEDGER NAME="{sync.esc(name)}"/>' for name in LEDGERS) + "</ENVELOPE>"
        if "LNGRPOpenBills" in xml:
            return '<ENVELOPE><BILL NAME="LN/1"><PARENT>Alpha &amp; Sons</PARENT></BILL><BILL NAME="B/9"><PARENT>Beta Ltd</PARENT></BILL></ENVELOPE>'
        return "<ENVELOPE>" + "".join(
            f'<VOUCHER REMOTEID="{remote}"><DATE>{day}</DATE><VOUCHERNUMBER>{number}</VOUCHERNUMBER><VOUCHERTYPENAME>Receipt</VOUCHERTYPENAME><REFERENCE>{reference}</REFERENCE><NARRATION>{narration}</NARRATION><MASTERID>9</MASTERID>'
            f'<ALLLEDGERENTRIES.LIST><LEDGERNAME>{bank}</LEDGERNAME><AMOUNT>-{amount}</AMOUNT><BANKALLOCATIONS.LIST><INSTRUMENTNUMBER>{utr}</INSTRUMENTNUMBER></BANKALLOCATIONS.LIST></ALLLEDGERENTRIES.LIST></VOUCHER>'
            for day, number, bank, amount, utr, narration, reference, remote in self.vouchers) + "</ENVELOPE>"


class ReceiptTest(unittest.TestCase):
    def setUp(self):
        self.tally, self.lines, self.results, self.calls, self.kept = FakeTally(), [line()], [], [], {}
        self.drop_report = False
        for name, value in {"tally": self.tally, "api": self.api, "log": lambda *a: None, "record": lambda: self.kept, "remember": lambda row, number, vid: self.kept.update({f"{sync.API_URL}|{row['id']}": {"voucherNo": number, "at": "2026-12-28T10:00:00"}})}.items():
            patch = mock.patch.object(sync, name, value)
            patch.start()
            self.addCleanup(patch.stop)

    def api(self, method, path, payload=None):
        self.calls.append(path)
        if path.endswith("/firms"):
            return [FIRM]
        if path.endswith("/bank-receipts"):
            return copy.deepcopy(self.lines)
        if path.endswith("/take"):
            return copy.deepcopy(next(row for row in self.lines if f"/{row['id']}/" in path))
        if self.drop_report:
            raise RuntimeError("no internet")
        self.results.append(payload)
        return {"ok": True}

    def go(self, post=True):
        sync.run_once(post, "", False)
        return self.results[-1] if self.results else None

    def test_posts_one_balanced_voucher(self):
        self.tally.add("20261201", "0041", "HDFC Bank", "5")
        result = self.go()
        self.assertEqual((result["status"], result["voucherNo"]), ("Posted", "0042"))
        xml = self.tally.posts[0]
        amounts = [sync.Decimal(a) for a in re.findall(r"</ISPARTYLEDGER><AMOUNT>(-?[\d.]+)", xml)]
        self.assertEqual(sum(amounts), 0)
        self.assertIn("<NAME>LN/1</NAME><BILLTYPE>Agst Ref</BILLTYPE><AMOUNT>500.00</AMOUNT>", xml)
        self.assertIn("<BILLTYPE>On Account</BILLTYPE><AMOUNT>500.00</AMOUNT>", xml)
        self.assertIn("<INSTRUMENTNUMBER>HDFCN52026122812345</INSTRUMENTNUMBER>", xml)
        self.assertIn("<SVCURRENTCOMPANY>Laxmi &amp; Co</SVCURRENTCOMPANY>", xml)

    def test_test_run_changes_nothing(self):
        self.go(post=False)
        self.assertEqual((self.tally.posts, self.results), ([], []))
        self.assertFalse([path for path in self.calls if path.endswith("/take")])

    def test_two_customers_in_one_voucher(self):
        second = {**line()["receipts"][0], "customer": {"name": "Beta", "tallyLedgerName": "Beta Ltd"}, "tdsAmount": 0, "netAmount": 100, "bills": [{"tallyInvNo": "B/9", "tds": 0, "net": 100, "deductionReason": "", "creditNotes": [], "deductionWithoutCreditNote": 0}]}
        self.lines = [line(amount=1080, receipts=[line()["receipts"][0], second])]
        self.assertEqual(self.go()["status"], "Posted")
        self.assertEqual(len(self.tally.posts), 1)
        self.assertIn("<LEDGERNAME>Beta Ltd</LEDGERNAME>", self.tally.posts[0])

    def test_already_in_tally_by_utr(self):
        self.tally.add("20261227", "9", "HDFC Bank", "980.00", narration="being NEFT hdfcn52026122812345 recd")
        self.assertEqual((self.go()["status"], self.results[0]["voucherNo"], self.tally.posts), ("Already in Tally", "9", []))

    def test_same_utr_other_amount(self):
        self.tally.add("20261228", "9", "HDFC Bank", "500.00", utr="HDFCN52026122812345")
        self.assertEqual(self.go()["status"], "Possible duplicate")

    def test_no_utr_same_day_and_amount(self):
        self.tally.add("20261228", "9", "HDFC Bank", "980.00", utr="OTHER12345678")
        self.assertEqual(self.go()["status"], "Posted")  # another UTR: another payment
        self.lines = [line(id=8, reference="", receipts=[{**line()["receipts"][0], "reference": ""}])]
        self.assertEqual(self.go()["status"], "Possible duplicate")
        self.lines[0]["postAnyway"] = True
        self.assertEqual(self.go()["status"], "Posted")

    def test_utr_written_in_the_bank_narration(self):
        bare_receipt = [{**line()["receipts"][0], "reference": ""}]
        for text, utr in (("NEFT-AXISN52026000004-MNO", "AXISN52026000004"), ("UPI/536212345678/RAJ", "536212345678"), ("CASH DEPOSIT GUWAHATI", ""), ("ACCOUNT TRANSFER 12345678901", "")):
            self.assertEqual(sync.utr_of(line(reference="", receipts=bare_receipt, narration=text)), utr)

    def test_hand_entry_without_utr(self):
        self.tally.add("20261228", "9", "HDFC Bank", "980.00")
        self.assertEqual(self.go()["status"], "Possible duplicate")

    def test_lost_answer_is_not_posted_twice(self):
        self.drop_report = True
        self.go()
        self.drop_report = False
        self.assertEqual(self.go()["status"], "Posted")
        self.assertEqual(len(self.tally.posts), 1)

    def test_deleted_in_tally_is_not_posted_again_by_itself(self):
        self.drop_report = True
        self.go()
        self.drop_report, self.tally.vouchers = False, []
        self.assertEqual(self.go()["status"], "Failed")
        self.assertEqual(len(self.tally.posts), 1)

    def test_what_is_wrong_is_reported(self):
        for change, words in (({"bankLedger": ""}, "not set"), ({"tdsLedger": "Nope"}, "not a ledger"), ({"amount": 900}, "add up")):
            self.lines = [line(**change)]
            result = self.go()
            self.assertEqual(result["status"], "Failed")
            self.assertIn(words, result["note"])
        self.lines = [line()]
        self.lines[0]["receipts"][0]["bills"][0]["tallyInvNo"] = "LN/404"
        self.assertIn("LN/404", self.go()["note"])
        self.lines, self.tally.refuse = [line()], "Voucher date is missing"
        self.assertIn("Voucher date is missing", self.go()["note"])

    def test_tally_closed_leaves_the_line_waiting(self):
        self.tally.closed = True
        self.assertIsNone(self.go())
        self.assertFalse([path for path in self.calls if path.endswith("/take")])

    def test_deduction_without_credit_note(self):
        self.lines[0]["receipts"][0]["bills"][0].update(deductionWithoutCreditNote=30, deductionReason="Shortage in supply")
        self.go()
        self.assertNotIn("Shortage", self.tally.posts[0])
        self.lines[0]["id"], self.lines[0]["reference"], self.lines[0]["postAnyway"] = 9, "", True
        with mock.patch.object(sync, "DEDUCTION_LEDGERS", {"shortage": "Shortage"}):
            self.assertEqual(self.go()["status"], "Posted")
        self.assertIn("<AMOUNT>530.00</AMOUNT></BILLALLOCATIONS.LIST>", self.tally.posts[1])
        self.assertIn("<LEDGERNAME>Shortage</LEDGERNAME>", self.tally.posts[1])


if __name__ == "__main__":
    unittest.main()
