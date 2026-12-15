"""
e-Invoice details from Tally -> LNGRP app (owner, 15-Dec-2026).

Reads (never writes) Tally sales vouchers that have an IRN and sends to the app:
IRN, Ack No, Ack Date, e-Way Bill No and the Signed QR Code text. The app saves
them on the matching invoice (by Tally invoice no.) so Billing Master shows them
and the invoice PDF prints the e-invoice QR.

Run on the Tally computer (D:\\LNGRP), same .env as the other invoice scripts
(TALLY_SYNC_API_URL, TALLY_SYNC_SECRET).

  python einvoice_sync.py                 # last 7 days, all firms with a Tally port
  python einvoice_sync.py --days 30
  python einvoice_sync.py --from 2026-11-17
  python einvoice_sync.py --dump          # print one voucher's e-invoice fields only (no save)
  python einvoice_sync.py --loop 15       # repeat every 15 minutes
"""
import argparse
import os
import re
import sys
import time
import xml.etree.ElementTree as ET
from datetime import date, datetime, timedelta

import requests

try:
    from dotenv import load_dotenv

    here = os.path.dirname(os.path.abspath(sys.executable if getattr(sys, "frozen", False) else __file__))
    for path in (os.path.join(here, ".env"), os.path.join(os.path.dirname(here), ".env"), os.path.join(os.path.dirname(os.path.dirname(here)), ".env")):
        if os.path.exists(path):
            load_dotenv(path)
            break
except Exception:
    pass

API_URL = os.getenv("TALLY_SYNC_API_URL", "").strip().rstrip("/")
API_SECRET = os.getenv("TALLY_SYNC_SECRET", os.getenv("TALLY_SYNC_API_SECRET", "")).strip()
TIMEOUT = 60


def api(method, path, payload=None):
    if not API_URL or not API_SECRET:
        raise SystemExit("TALLY_SYNC_API_URL / TALLY_SYNC_SECRET missing in .env")
    r = requests.request(method, f"{API_URL}{path}", json=payload, timeout=TIMEOUT,
                         headers={"x-tally-sync-secret": API_SECRET, "Content-Type": "application/json"})
    if r.status_code >= 400:
        raise RuntimeError(f"{path}: HTTP {r.status_code} {r.text[:300]}")
    return r.json()


def tally_date(d):
    return d.strftime("%Y%m%d")


def request_xml(from_d, to_d):
    # Sales vouchers in the period with their e-invoice fields.
    return f"""<ENVELOPE><HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>LNGRPEInv</ID></HEADER>
<BODY><DESC><STATICVARIABLES><SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
<SVFROMDATE>{tally_date(from_d)}</SVFROMDATE><SVTODATE>{tally_date(to_d)}</SVTODATE></STATICVARIABLES>
<TDL><TDLMESSAGE><COLLECTION NAME="LNGRPEInv" ISMODIFY="No"><TYPE>Voucher</TYPE>
<FILTERS>LNGRPIsSales</FILTERS>
<FETCH>Date, VoucherNumber, VoucherTypeName, IRN, IRNAckNo, IRNAckDate, IRNQRCode, EWayBillDetails.*, *</FETCH>
</COLLECTION><SYSTEM TYPE="Formulae" NAME="LNGRPIsSales">$$IsSales:$VoucherTypeName</SYSTEM></TDLMESSAGE></TDL>
</DESC></BODY></ENVELOPE>"""


def clean_xml(text):
    # Tally can send control characters / bad entities that break the XML parser.
    text = re.sub(r"&#(?:[0-8]|1[124-9]|2[0-9]|3[01]);", "", text)
    return re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f]", "", text)


def first(el, *names):
    """First non-empty child text among tag names (case-insensitive), searched at any depth."""
    wanted = {n.upper() for n in names}
    for node in el.iter():
        if node.tag.upper() in wanted and (node.text or "").strip():
            return node.text.strip()
    return ""


def find_like(el, pattern):
    rx = re.compile(pattern, re.I)
    for node in el.iter():
        if rx.search(node.tag) and (node.text or "").strip():
            return node.text.strip()
    return ""


def to_iso(tally_d):
    t = re.sub(r"[^0-9A-Za-z-]", "", tally_d or "")
    for fmt in ("%Y%m%d", "%d-%b-%Y", "%d-%b-%y", "%d-%m-%Y"):
        try:
            return datetime.strptime(t, fmt).date().isoformat()
        except ValueError:
            pass
    return tally_d or ""


def read_firm(port, from_d, to_d):
    url = f"http://127.0.0.1:{port}"
    r = requests.post(url, data=request_xml(from_d, to_d).encode("utf-8"), timeout=TIMEOUT)
    root = ET.fromstring(clean_xml(r.content.decode("utf-8", errors="ignore")))
    out = []
    for v in root.iter("VOUCHER"):
        irn = first(v, "IRN")
        if not irn:
            continue
        out.append({
            "el": v,
            "tallyInvNo": first(v, "VOUCHERNUMBER"),
            "irn": irn,
            "ackNo": first(v, "IRNACKNO") or find_like(v, r"ACKNO"),
            "ackDate": to_iso(first(v, "IRNACKDATE") or find_like(v, r"ACKDATE")),
            "eWayBillNo": find_like(v, r"^BILLNUMBER$") or find_like(v, r"EWAYBILLNO"),
            "signedQr": first(v, "IRNQRCODE") or find_like(v, r"QRCODE|SIGNEDQR"),
        })
    return out


def run_once(args):
    to_d = date.today()
    from_d = datetime.strptime(args.from_date, "%Y-%m-%d").date() if args.from_date else to_d - timedelta(days=args.days)
    firms = api("GET", "/api/tally-sync/firms")
    print(f"[{datetime.now():%H:%M:%S}] {from_d} to {to_d}, {len(firms)} firm(s)")
    for firm in firms:
        name, port = firm.get("firmName"), firm.get("tallyPortNo")
        try:
            vouchers = read_firm(port, from_d, to_d)
        except Exception as exc:
            print(f"  {name} (port {port}): Tally not reachable - {exc}")
            continue
        print(f"  {name} (port {port}): {len(vouchers)} voucher(s) with IRN")
        if args.dump:
            if vouchers:
                v = vouchers[0]
                print(f"  --- {v['tallyInvNo']} e-invoice related tags ---")
                for node in v["el"].iter():
                    if re.search(r"IRN|ACK|QR|EWAY|BILLNUMBER", node.tag, re.I) and (node.text or "").strip():
                        print(f"   {node.tag} = {(node.text or '').strip()[:120]}")
                print(f"  parsed: ackNo={v['ackNo']} ackDate={v['ackDate']} eWay={v['eWayBillNo']} qr_len={len(v['signedQr'])}")
            continue
        for i in range(0, len(vouchers), 100):
            batch = [{k: v[k] for k in ("tallyInvNo", "irn", "ackNo", "ackDate", "eWayBillNo", "signedQr")} for v in vouchers[i:i + 100]]
            res = api("POST", "/api/tally-sync/invoices/einvoice", {"firmId": firm.get("id"), "invoices": batch})
            counts = {}
            for row in res.get("results", []):
                counts[row["status"]] = counts.get(row["status"], 0) + 1
            print(f"    sent {len(batch)}: {counts}")


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--days", type=int, default=7)
    p.add_argument("--from", dest="from_date")
    p.add_argument("--dump", action="store_true")
    p.add_argument("--loop", type=int, default=0, help="repeat every N minutes")
    args = p.parse_args()
    while True:
        try:
            run_once(args)
        except Exception as exc:
            print(f"ERROR: {exc}")
        if not args.loop or args.dump:
            break
        time.sleep(args.loop * 60)


if __name__ == "__main__":
    main()
