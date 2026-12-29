#!/usr/bin/env python3
"""Bank receipts: posts the money approved on the bank statement (Receipts ->
Bank Receipt Approval in the app) to Tally as Receipt vouchers.

One bank line = one Receipt voucher:
    Bank ledger (Bank Master)        Dr  amount received
    TDS ledger (Bank Master)         Dr  TDS, if any
    Customer                         Cr  amount received + TDS
        invoices as Agst Ref with the Tally invoice no., the rest On Account
Credit notes are in Tally already and are never posted here. A deduction with
no credit note stays open on the invoice, unless DEDUCTION_LEDGERS below names
a ledger for it.

Before posting, Tally itself is checked:
    same cheque / UTR no. and amount            -> not posted, "Already in Tally"
    same cheque / UTR no., another amount       -> not posted, "Possible duplicate"
    same bank, date and amount, and no UTR on
    one of the two (a cash deposit, for example)-> not posted, "Possible duplicate"
The accountant decides those in the app (Pending Tally Posting).

Usage:
    python receipt_sync.py                  # TEST: shows what it would post, changes nothing
    python receipt_sync.py --post           # posts once
    python receipt_sync.py --post --watch   # posts, and looks again every minute
    python receipt_sync.py --firm LNKI      # one firm (short name, name or id)
    python receipt_sync.py --xml            # test, and print the voucher XML too

Settings (.env in this folder, in TallyCodes or in the project root):
    TALLY_SYNC_SECRET    sync secret (same as the invoice sync)
    RECEIPT_API_URL      app address (default https://system.lngrp.in)
    TALLY_HOST           Tally computer (default 127.0.0.1)
"""

import argparse
import json
import os
import re
import socket
import sys
import time
import xml.etree.ElementTree as ET
from datetime import date, datetime, timedelta
from decimal import Decimal

import requests

try:
    from dotenv import load_dotenv
except ImportError:  # python-dotenv is optional
    load_dotenv = None

# ---------------------------------------------------------------------------
# Your settings
# ---------------------------------------------------------------------------

VOUCHER_TYPE = "Receipt"

# Deductions that have no credit note. Left empty, they are not posted: the
# invoice stays open in Tally for that amount. To post them, write a word of the
# deduction reason and the Tally ledger (debited), for example:
#   DEDUCTION_LEDGERS = {"rate difference": "Rate Difference", "shortage": "Shortage and Damage"}
# The word "*" catches every other reason.
DEDUCTION_LEDGERS = {}

# True: an invoice that is not an open bill of the customer in Tally is reported
# and nothing is posted. False: it is posted against that number all the same.
CHECK_BILLS = True

# ---------------------------------------------------------------------------

HERE = os.path.dirname(os.path.abspath(__file__))
FOLDERS = [HERE, os.path.dirname(HERE), os.path.dirname(os.path.dirname(HERE))]
RECORD_FILE = os.path.join(HERE, "posted_receipts.json")  # what this computer has posted
ONE_COPY_PORT = 47615  # held while running, so two copies never post side by side


def load_env():
    if load_dotenv:
        for folder in FOLDERS:
            for path in (os.path.join(folder, ".env"), os.path.join(folder, "invoice", ".env")):
                if os.path.exists(path):
                    load_dotenv(path)


load_env()
API_URL = (os.getenv("RECEIPT_API_URL") or "https://system.lngrp.in").strip().rstrip("/")
TALLY_HOST = os.getenv("TALLY_HOST", "127.0.0.1").strip()
TALLY_TIMEOUT = float(os.getenv("TALLY_READ_TIMEOUT", "120"))


def sync_secret():
    secret = (os.getenv("TALLY_SYNC_SECRET") or os.getenv("TALLY_SYNC_API_SECRET") or "").strip()
    if secret:
        return secret
    # Not in .env: the one the invoice sync uses.
    for folder in FOLDERS:
        try:
            with open(os.path.join(folder, "invoice", "invFirm1.py"), encoding="utf-8") as handle:
                match = re.search(r'os\.getenv\("TALLY_SYNC_API_SECRET",\s*"([^"]*)"\)', handle.read())
            if match:
                return match.group(1)
        except OSError:
            continue
    return ""


SECRET = sync_secret()


class TallyClosed(Exception):
    """Tally cannot be reached or did not answer: tried again in the next round."""


class CannotPost(Exception):
    """Something must be put right first. The text is shown on the line in the app."""


def log(level, message):
    print(f"{datetime.now():%d-%m %H:%M:%S} [{level}] {message}", flush=True)


def api(method, path, payload=None):
    response = requests.request(method, f"{API_URL}{path}", json=payload, headers={"x-tally-sync-secret": SECRET, "Content-Type": "application/json"}, timeout=(15, 120))
    try:
        body = response.json()
    except ValueError:
        raise RuntimeError(f"the app gave no proper answer for {path} (HTTP {response.status_code}). Is this version of the app live?") from None
    if response.status_code >= 400:
        raise RuntimeError(f"the app answered: {body.get('error') if isinstance(body, dict) else body}")
    return body


# ---------- small things ----------

def money(value):
    return Decimal(str(value or 0)).quantize(Decimal("0.01"))


def esc(value):
    return str(value or "").replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace('"', "&quot;")


def same_name(value):
    return re.sub(r"\s+", " ", str(value or "")).strip().upper()


def bare(value):
    """A cheque / UTR no. without spaces, signs and leading zeros."""
    return re.sub(r"[^A-Z0-9]", "", str(value or "").upper()).lstrip("0")


def words_of(text):
    """Every run of letters and digits in a text, as bare() writes it."""
    return {word for word in (bare(part) for part in re.split(r"[^A-Za-z0-9]+", str(text or ""))) if word}


def clean_xml(text):
    text = re.sub(r"[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]", "", str(text or ""))
    text = re.sub(r"&#([0-8]|1[124-9]|2[0-9]|3[01]);", "", text)
    text = re.sub(r"&#x0*([0-8BCEF]|1[0-9A-F]);", "", text, flags=re.IGNORECASE)
    return re.sub(r"&(?!amp;|lt;|gt;|quot;|apos;|#\d+;|#x[0-9A-Fa-f]+;)", "&amp;", text)


def child_text(node, tag):
    found = node.find(tag)
    return (found.text or "").strip() if found is not None and found.text else ""


def number_in(text):
    match = re.search(r"-?[\d,]*\.?\d+", str(text or ""))
    return money(match.group(0).replace(",", "")) if match else money(0)


def tally_day(value):
    for fmt in ("%Y%m%d", "%d-%b-%Y", "%d-%b-%y"):
        try:
            return datetime.strptime((value or "").strip(), fmt).date()
        except ValueError:
            continue
    return None


# ---------- Tally ----------

def tally(firm, xml):
    url = f"http://{TALLY_HOST}:{firm['tallyPortNo']}"
    try:
        response = requests.post(url, data=xml.encode("utf-8"), headers={"Content-Type": "text/xml; charset=utf-8"}, timeout=(10, TALLY_TIMEOUT))
        response.raise_for_status()
    except requests.RequestException as error:
        raise TallyClosed(f"Tally did not answer for {firm['firmName']} (port {firm['tallyPortNo']}). Is it open with this company? {type(error).__name__}") from error
    response.encoding = "utf-8"
    return clean_xml(response.text)


def read_collection(firm, name, kind, fetch, tag, days=None, condition=""):
    dates = f"<SVFROMDATE>{days[0]:%Y%m%d}</SVFROMDATE><SVTODATE>{days[1]:%Y%m%d}</SVTODATE>" if days else ""
    fetches = "".join(f"<FETCH>{line}</FETCH>" for line in fetch)
    rule = f'<SYSTEM TYPE="Formulae" NAME="{name}Rule">{esc(condition)}</SYSTEM>' if condition else ""
    text = tally(firm, f"""<ENVELOPE><HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>{name}</ID></HEADER>
<BODY><DESC><STATICVARIABLES><SVCURRENTCOMPANY>{esc(firm['firmName'])}</SVCURRENTCOMPANY>{dates}<SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT></STATICVARIABLES>
<TDL><TDLMESSAGE><COLLECTION NAME="{name}" ISMODIFY="No"><TYPE>{kind}</TYPE>{fetches}{f'<FILTER>{name}Rule</FILTER>' if rule else ''}</COLLECTION>{rule}</TDLMESSAGE></TDL></DESC></BODY></ENVELOPE>""")
    if "<LINEERROR>" in text.upper():
        raise TallyClosed(f"{firm['firmName']}: Tally answered: {re.sub(r'<[^>]+>', ' ', text).strip()[:300]}")
    try:
        root = ET.fromstring(text)
    except ET.ParseError as error:
        raise TallyClosed(f"{firm['firmName']}: Tally's answer could not be read ({error})") from error
    return list(root.iter(tag))


def year_of(day):
    start = day.year if day.month >= 4 else day.year - 1
    return date(start, 4, 1), date(start + 1, 3, 31)


class Books:
    """What this round needs from one Tally company, read once."""

    def __init__(self, firm):
        self.firm = firm
        self.years = {}
        self.ledgers = {same_name(node.get("NAME") or child_text(node, "NAME")): (node.get("NAME") or child_text(node, "NAME")) for node in read_collection(firm, "LNGRPLedgers", "Ledger", ["Name"], "LEDGER")}
        self.ledgers.pop("", None)
        if not self.ledgers:
            raise TallyClosed(f"{firm['firmName']}: Tally gave no ledgers. Is this company open?")
        self.open_bills = None

    def ledger(self, name, what):
        if not str(name or "").strip():
            raise CannotPost(f"{what} is not set in the app.")
        found = self.ledgers.get(same_name(name))
        if not found:
            raise CannotPost(f"{what} \"{name}\" is not a ledger in Tally ({self.firm['firmName']}).")
        return found

    def bills_of(self, ledger):
        if self.open_bills is None:
            self.open_bills = {}
            for node in read_collection(self.firm, "LNGRPOpenBills", "Bills", ["Name, Parent, ClosingBalance"], "BILL"):
                name = node.get("NAME") or child_text(node, "NAME")
                self.open_bills.setdefault(same_name(child_text(node, "PARENT")), {})[same_name(name)] = name
        return self.open_bills.get(same_name(ledger), {})

    def receipts(self, day):
        """Every Receipt voucher of the financial year of a day, a week before it included."""
        first, last = year_of(day)
        if first not in self.years:
            nodes = read_collection(self.firm, "LNGRPReceipts", "Voucher", [
                "Date, VoucherNumber, VoucherTypeName, Reference, Narration, GUID, RemoteID, MasterID",
                "AllLedgerEntries.LedgerName, AllLedgerEntries.Amount",
                "AllLedgerEntries.BankAllocations.InstrumentNumber, AllLedgerEntries.BankAllocations.UniqueReferenceNumber, AllLedgerEntries.BankAllocations.Amount",
            ], "VOUCHER", (first - timedelta(days=7), last), "$$IsReceipt:$VoucherTypeName AND NOT $IsCancelled AND NOT $IsOptional")
            self.years[first] = [read_voucher(node) for node in nodes]
        return self.years[first]

    def forget(self, day):
        self.years.pop(year_of(day)[0], None)


def read_voucher(node):
    entries, marks = [], set()
    for entry in list(node.findall("ALLLEDGERENTRIES.LIST")) or list(node.findall("LEDGERENTRIES.LIST")):
        entries.append((same_name(child_text(entry, "LEDGERNAME")), number_in(child_text(entry, "AMOUNT"))))
        for bank in entry.findall("BANKALLOCATIONS.LIST"):
            marks |= {mark for mark in (bare(child_text(bank, "INSTRUMENTNUMBER")), bare(child_text(bank, "UNIQUEREFERENCENUMBER"))) if mark}
    narration, reference = child_text(node, "NARRATION"), child_text(node, "REFERENCE")
    return {
        "date": tally_day(child_text(node, "DATE")), "number": child_text(node, "VOUCHERNUMBER"), "type": child_text(node, "VOUCHERTYPENAME") or node.get("VCHTYPE", ""),
        "id": child_text(node, "MASTERID") or child_text(node, "GUID"), "remote": node.get("REMOTEID", "") or child_text(node, "REMOTEID"),
        "reference": reference, "entries": entries, "marks": marks, "words": words_of(narration) | words_of(reference),
    }


def received(voucher, bank):
    """What a voucher brings into a bank ledger (a debit is minus in Tally's XML)."""
    return -sum((amount for name, amount in voucher["entries"] if name == same_name(bank)), money(0))


def next_number(vouchers, day):
    """The most used number series of the year, plus 1, as the invoice sync does. Empty when there is none yet."""
    first, last = year_of(day)
    series = {}
    for voucher in vouchers:
        match = re.match(r"^(.*?)(\d+)$", voucher["number"])
        if match and voucher["date"] and first <= voucher["date"] <= last and same_name(voucher["type"]) == same_name(VOUCHER_TYPE):
            entry = series.setdefault(match.group(1), [0, -1, 0])
            entry[0] += 1
            entry[1] = max(entry[1], int(match.group(2)))
            entry[2] = max(entry[2], len(match.group(2)) if match.group(2).startswith("0") else 0)
    if not series:
        return ""
    prefix, (_, highest, width) = max(series.items(), key=lambda item: (item[1][0], item[1][1]))
    return f"{prefix}{str(highest + 1).zfill(width)}"


# ---------- one bank line ----------

def mark_of(line):
    return f"LNGRP-BANK-{line['id']}"


def utr_of(line):
    """The bank's cheque / UTR no., else the payment advice's, else a UTR written in the bank narration."""
    known = line["reference"] or next((receipt["reference"] for receipt in line["receipts"] if receipt["reference"]), "")
    if known:
        return known
    written = [word for word in re.split(r"[^A-Z0-9]+", line["narration"].upper()) if re.fullmatch(r"[A-Z]{4}[A-Z0-9]{9,18}|\d{12}", word) and sum(sign.isdigit() for sign in word) >= 8]
    return written[0] if len(written) == 1 else ""


def own_voucher(line, vouchers):
    """The voucher this script made for this line, if it is there already."""
    return next((voucher for voucher in vouchers if mark_of(line) in (voucher["remote"], voucher["reference"])), None)


def find_duplicate(line, bank, vouchers):
    """(status, voucher, reason) when this money seems to be in Tally already, else None."""
    utr, amount, day = bare(utr_of(line)), money(line["amount"]), datetime.strptime(line["date"], "%Y-%m-%d").date()
    others = [voucher for voucher in vouchers if not voucher["reference"].startswith("LNGRP-BANK-")]
    if len(utr) >= 5:
        same = [voucher for voucher in vouchers if utr in voucher["marks"] or utr in voucher["words"]]
        for voucher in same:
            if received(voucher, bank) == amount:
                return "Already in Tally", voucher, f"Same cheque or UTR no. and amount on {voucher['date']:%d-%m-%Y}"
        if same and len(utr) >= 10:  # a short cheque no. can belong to two banks
            return "Possible duplicate", same[0], f"Same cheque or UTR no. on {same[0]['date']:%d-%m-%Y}, but another amount or bank"
    for voucher in others:
        if voucher["date"] == day and received(voucher, bank) == amount and (not utr or not voucher["marks"]):
            return "Possible duplicate", voucher, "Same bank, date and amount, and no cheque or UTR no. to tell them apart"
    return None


def deduction_ledger(reason):
    for word, ledger in DEDUCTION_LEDGERS.items():
        if word != "*" and word.lower() in str(reason or "").lower():
            return ledger
    return DEDUCTION_LEDGERS.get("*", "")


def build(line, books):
    """The voucher as plain data, every name checked in Tally first."""
    bank = books.ledger(line["bankLedger"], f"The Tally ledger of {line['bankName'] or 'the bank account'} in the Bank Master")
    if not line["receipts"]:
        raise CannotPost("No receipt is linked with this bank line.")
    debits, credits, notes = {}, [], []
    for receipt in line["receipts"]:
        customer = books.ledger(receipt["customer"].get("tallyLedgerName") or receipt["customer"].get("name"), "The customer")
        tds = money(receipt["tdsAmount"])
        total = money(receipt["netAmount"]) + tds
        if tds:
            ledger = books.ledger(line["tdsLedger"], "The TDS ledger of this firm in the Bank Master")
            debits[ledger] = debits.get(ledger, money(0)) + tds
        bills = {}
        for bill in receipt["bills"]:
            amount = money(bill["net"]) + money(bill["tds"])
            left = money(bill["deductionWithoutCreditNote"])
            if left:
                name = deduction_ledger(bill["deductionReason"])
                if name:
                    ledger = books.ledger(name, "The deduction ledger in receipt_sync.py")
                    debits[ledger] = debits.get(ledger, money(0)) + left
                    amount += left
                    total += left
                else:
                    notes.append(f"{bill['tallyInvNo']}: deduction {left} has no credit note, stays open in Tally")
            for note in bill["creditNotes"]:
                notes.append(f"{bill['tallyInvNo']}: credit note {note['creditNoteNo']} {money(note['amount'])} is in Tally already, not posted")
            if amount:
                bills[bill["tallyInvNo"]] = bills.get(bill["tallyInvNo"], money(0)) + amount
        if CHECK_BILLS and bills:
            known = books.bills_of(customer)
            missing = [name for name in bills if same_name(name) not in known]
            if missing:
                raise CannotPost(f"Not an open bill of {customer} in Tally: {', '.join(missing)}. Correct the invoice, or leave the money On Account.")
            bills = {known[same_name(name)]: amount for name, amount in bills.items()}
        credits.append({"ledger": customer, "amount": total, "bills": bills, "onAccount": total - sum(bills.values(), money(0))})
    amount = money(line["amount"])
    if sum((entry["amount"] for entry in credits), money(0)) != amount + sum(debits.values(), money(0)):
        raise CannotPost("The receipts do not add up to the amount the bank received.")
    narration = " | ".join(dict.fromkeys(receipt["narration"] for receipt in line["receipts"]))
    return {"bank": bank, "amount": amount, "debits": debits, "credits": credits, "narration": narration, "notes": notes}


TRANSFER = {"NEFT": "NEFT", "RTGS": "RTGS", "IMPS": "IMPS"}


def voucher_xml(firm, line, voucher, number):
    day = line["date"].replace("-", "")
    mode = next((receipt["mode"] for receipt in line["receipts"] if receipt["mode"]), "") or line["type"]
    kind = "Inter Bank Transfer" if mode in TRANSFER else "Cheque/DD" if mode == "Cheque" else "Others"
    parties = ""
    for entry in voucher["credits"]:
        bills = [("Agst Ref", name, amount) for name, amount in entry["bills"].items()]
        if entry["onAccount"]:
            bills.append(("On Account", "", entry["onAccount"]))
        allocations = "".join(f"<BILLALLOCATIONS.LIST>{f'<NAME>{esc(name)}</NAME>' if name else ''}<BILLTYPE>{kind_}</BILLTYPE><AMOUNT>{amount}</AMOUNT></BILLALLOCATIONS.LIST>" for kind_, name, amount in bills)
        parties += f"""
<ALLLEDGERENTRIES.LIST><LEDGERNAME>{esc(entry['ledger'])}</LEDGERNAME><ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE><LEDGERFROMITEM>No</LEDGERFROMITEM><ISPARTYLEDGER>Yes</ISPARTYLEDGER><AMOUNT>{entry['amount']}</AMOUNT>{allocations}</ALLLEDGERENTRIES.LIST>"""
    others = "".join(f"""
<ALLLEDGERENTRIES.LIST><LEDGERNAME>{esc(name)}</LEDGERNAME><ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE><LEDGERFROMITEM>No</LEDGERFROMITEM><ISPARTYLEDGER>No</ISPARTYLEDGER><AMOUNT>-{amount}</AMOUNT></ALLLEDGERENTRIES.LIST>""" for name, amount in voucher["debits"].items())
    utr = utr_of(line)
    return f"""<ENVELOPE><HEADER><TALLYREQUEST>Import Data</TALLYREQUEST></HEADER><BODY><IMPORTDATA>
<REQUESTDESC><REPORTNAME>Vouchers</REPORTNAME><STATICVARIABLES><SVCURRENTCOMPANY>{esc(firm['firmName'])}</SVCURRENTCOMPANY></STATICVARIABLES></REQUESTDESC>
<REQUESTDATA><TALLYMESSAGE xmlns:UDF="TallyUDF">
<VOUCHER REMOTEID="{mark_of(line)}" VCHTYPE="{esc(VOUCHER_TYPE)}" ACTION="Create" OBJVIEW="Accounting Voucher View">
<DATE>{day}</DATE><EFFECTIVEDATE>{day}</EFFECTIVEDATE><VOUCHERTYPENAME>{esc(VOUCHER_TYPE)}</VOUCHERTYPENAME>{f'<VOUCHERNUMBER>{esc(number)}</VOUCHERNUMBER>' if number else ''}
<REFERENCE>{mark_of(line)}</REFERENCE><PARTYLEDGERNAME>{esc(voucher['credits'][0]['ledger'])}</PARTYLEDGERNAME><PERSISTEDVIEW>Accounting Voucher View</PERSISTEDVIEW>
<NARRATION>{esc(voucher['narration'])}</NARRATION>{parties}
<ALLLEDGERENTRIES.LIST><LEDGERNAME>{esc(voucher['bank'])}</LEDGERNAME><ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE><LEDGERFROMITEM>No</LEDGERFROMITEM><ISPARTYLEDGER>No</ISPARTYLEDGER><AMOUNT>-{voucher['amount']}</AMOUNT>
<BANKALLOCATIONS.LIST><DATE>{day}</DATE><INSTRUMENTDATE>{day}</INSTRUMENTDATE><TRANSACTIONTYPE>{kind}</TRANSACTIONTYPE>{f'<TRANSFERMODE>{TRANSFER[mode]}</TRANSFERMODE>' if mode in TRANSFER else ''}{f'<INSTRUMENTNUMBER>{esc(utr)}</INSTRUMENTNUMBER>' if utr else ''}<PAYMENTFAVOURING>{esc(voucher['credits'][0]['ledger'])}</PAYMENTFAVOURING><AMOUNT>-{voucher['amount']}</AMOUNT></BANKALLOCATIONS.LIST></ALLLEDGERENTRIES.LIST>{others}
</VOUCHER></TALLYMESSAGE></REQUESTDATA></IMPORTDATA></BODY></ENVELOPE>"""


def check_import(text):
    counts = {tag: int(match.group(1)) for tag in ("CREATED", "ALTERED", "ERRORS", "EXCEPTIONS") for match in [re.search(rf"<{tag}>\s*(\d+)\s*</{tag}>", text, re.IGNORECASE)] if match}
    errors = [re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", error)).strip() for error in re.findall(r"<LINEERROR>(.*?)</LINEERROR>", text, re.IGNORECASE | re.DOTALL)]
    if counts.get("CREATED", 0) + counts.get("ALTERED", 0) < 1 or errors:
        raise CannotPost("Tally refused the voucher: " + ("; ".join(errors) or re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", text)).strip()[:300] or "no reason given"))
    match = re.search(r"<LASTVCHID>\s*(\d+)\s*</LASTVCHID>", text, re.IGNORECASE)
    return match.group(1) if match else ""


def show(line, voucher, number):
    log("TEST", f"  {datetime.strptime(line['date'], '%Y-%m-%d'):%d-%m-%Y}  Receipt {number or '(Tally gives the number)'}  UTR {utr_of(line) or 'none'}")
    log("TEST", f"    Dr {voucher['bank']}  {voucher['amount']:,}")
    for name, amount in voucher["debits"].items():
        log("TEST", f"    Dr {name}  {amount:,}")
    for entry in voucher["credits"]:
        log("TEST", f"    Cr {entry['ledger']}  {entry['amount']:,}")
        for name, amount in entry["bills"].items():
            log("TEST", f"         Agst Ref {name}  {amount:,}")
        if entry["onAccount"]:
            log("TEST", f"         On Account  {entry['onAccount']:,}")
    log("TEST", f"    Narration: {voucher['narration']}")
    for note in voucher["notes"]:
        log("TEST", f"    Note: {note}")


def record():
    try:
        with open(RECORD_FILE, encoding="utf-8") as handle:
            return json.load(handle)
    except (OSError, ValueError):
        return {}


def remember(line, number, voucher_id):
    data = record()
    data[f"{API_URL}|{line['id']}"] = {"voucherNo": number, "voucherId": voucher_id, "at": datetime.now().isoformat(timespec="seconds"), "date": line["date"], "amount": str(line["amount"])}
    with open(RECORD_FILE + ".new", "w", encoding="utf-8") as handle:
        json.dump(data, handle, indent=1)
    os.replace(RECORD_FILE + ".new", RECORD_FILE)


def report(line, status, number="", voucher_id="", note=""):
    api("POST", f"/api/tally-sync/bank-receipts/{line['id']}/result", {"status": status, "voucherNo": number, "voucherId": voucher_id, "voucherDate": line["date"], "note": note})


def handle(line, firm, books, post, print_xml):
    title = f"{firm.get('shortName') or firm['firmName']}: {money(line['amount']):,} of {datetime.strptime(line['date'], '%Y-%m-%d'):%d-%m-%Y}"
    day = datetime.strptime(line["date"], "%Y-%m-%d").date()
    vouchers = books.receipts(day)  # Tally must answer before the line is taken
    if post:
        line = api("POST", f"/api/tally-sync/bank-receipts/{line['id']}/take", {"computer": socket.gethostname()})
    try:
        own = own_voucher(line, vouchers)
        if own:  # posted before, only the app did not hear of it
            log("OK", f"{title}: is in Tally as {own['number']}")
            if post:
                report(line, "Posted", own["number"], own["id"])
            return
        noted = record().get(f"{API_URL}|{line['id']}")
        if noted:
            raise CannotPost(f"This computer posted it on {noted['at'][:16].replace('T', ' ')} as {noted['voucherNo'] or 'a Receipt'}, but it is not in Tally now. Was it deleted there? To post it again, delete {os.path.basename(RECORD_FILE)} on the Tally computer; otherwise mark it Don't post to Tally.")
        bank = books.ledger(line["bankLedger"], f"The Tally ledger of {line['bankName'] or 'the bank account'} in the Bank Master")
        found = None if line["postAnyway"] else find_duplicate(line, bank, vouchers)
        if found:
            status, other, note = found
            log("SKIP", f"{title}: {status}, voucher {other['number']}. {note}")
            if post:
                report(line, status, other["number"], other["id"], note)
            return
        voucher = build(line, books)
        number = next_number(vouchers, day)
        xml = voucher_xml(firm, line, voucher, number)
        if not post:
            log("TEST", f"{title}: would be posted")
            show(line, voucher, number)
            if print_xml:
                print(xml)
            return
        voucher_id = check_import(tally(firm, xml))
        remember(line, number, voucher_id)
        books.forget(day)
        # The number Tally really gave.
        try:
            own = own_voucher(line, books.receipts(day))
        except TallyClosed:
            own = None
        number, voucher_id = (own["number"], own["id"] or voucher_id) if own else (number, voucher_id)
        report(line, "Posted", number, voucher_id)
        books.open_bills = None
        log("OK", f"{title}: posted as Receipt {number or voucher_id}")
    except CannotPost as error:
        log("ERROR", f"{title}: {error}")
        if post:
            report(line, "Failed", note=str(error))


def run_once(post, firm_filter, print_xml):
    lines = api("GET", "/api/tally-sync/bank-receipts")
    if not lines:
        return 0
    firms = {str(firm["id"]): firm for firm in api("GET", "/api/tally-sync/firms")}
    by_firm = {}
    for line in lines:
        by_firm.setdefault(str(line["firmId"]), []).append(line)
    for firm_id, firm_lines in by_firm.items():
        firm = firms.get(firm_id)
        if not firm:
            log("ERROR", f"{len(firm_lines)} lines wait for a firm that has no Tally port in the app (Firms).")
            continue
        if firm_filter and firm_filter.strip().upper() not in {str(firm.get(key) or "").strip().upper() for key in ("id", "firmName", "shortName")}:
            continue
        try:
            books = Books(firm)
            for line in firm_lines:
                try:
                    handle(line, firm, books, post, print_xml)
                except TallyClosed:
                    raise
                except Exception as error:  # one line must not stop the others; it is looked at again in the next round
                    log("ERROR", f"Bank line {line.get('id')}: {error}")
        except TallyClosed as error:
            log("WAIT", str(error))
    return len(lines)


def main():
    parser = argparse.ArgumentParser(description="Posts approved bank receipts to Tally. Without --post it only shows what it would do.")
    parser.add_argument("--post", action="store_true", help="really post to Tally")
    parser.add_argument("--watch", action="store_true", help="keep running")
    parser.add_argument("--interval", type=float, default=60, help="seconds between rounds with --watch (default 60)")
    parser.add_argument("--firm", default="", help="only this firm (short name, name or id)")
    parser.add_argument("--xml", action="store_true", help="test: print the voucher XML too")
    args = parser.parse_args()
    if not SECRET:
        log("ERROR", "TALLY_SYNC_SECRET is not set (.env) and could not be read from ../invoice/invFirm1.py.")
        return 1
    guard = socket.socket()
    try:
        guard.bind(("127.0.0.1", ONE_COPY_PORT))
    except OSError:
        if args.post:
            log("ERROR", "The receipt script is already running on this computer.")
            return 1
    log("START", f"{'Posting to Tally' if args.post else 'TEST only: nothing is posted'}. App: {API_URL}")
    while True:
        try:
            if not run_once(args.post, args.firm, args.xml) and not args.watch:
                log("OK", "Nothing is waiting for Tally.")
        except Exception as error:
            log("ERROR", f"{type(error).__name__}: {error}")
            if not args.watch:
                return 1
        if not args.watch:
            return 0
        time.sleep(max(20, args.interval))


if __name__ == "__main__":
    try:
        sys.exit(main())
    except KeyboardInterrupt:
        pass
