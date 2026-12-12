#!/usr/bin/env python3
"""Sales Audit: read Sales vouchers from each firm's Tally company and send
them to the app (Audit Dashboard -> Sales).

For every firm that has a Tally port (firms.tallyPortNo), the script reads all
Sales vouchers (any voucher type under Sales, not cancelled, not optional) of
the last N days (default 15) and uploads them. Each upload replaces that
firm's vouchers for those dates, so a voucher deleted or changed in Tally is
corrected on the next run. If Tally cannot be read, the error is shown on the
Audit Dashboard and the previous figures are kept.

Usage:
    python sales_audit_sync.py                 # once, all firms, last 15 days
    python sales_audit_sync.py --watch         # every 15 minutes
    python sales_audit_sync.py --days 30       # a longer window
    python sales_audit_sync.py --firm LNKI     # one firm (short name, name or id)
    python sales_audit_sync.py --dry-run       # read Tally, print, upload nothing

Settings (.env next to this file, in TallyCodes, or in the project root):
    TALLY_AUDIT_API_URL  app address (default https://system.lngrp.in)
    TALLY_SYNC_SECRET    sync secret (same as the invoice sync)
    TALLY_HOST           Tally computer, default 127.0.0.1
"""

import argparse
import os
import re
import socket
import sys
import time
import xml.etree.ElementTree as ET
from datetime import date, datetime, timedelta

import requests

try:
    from dotenv import load_dotenv
except ImportError:  # python-dotenv is optional
    load_dotenv = None

HERE = os.path.dirname(os.path.abspath(sys.executable if getattr(sys, "frozen", False) else __file__))


def _search_dirs():
    """This folder and up to three folders above it (the .exe may sit in TallyAudit\\exe)."""
    dirs, current = [os.getcwd()], HERE
    for _ in range(4):
        dirs.append(current)
        current = os.path.dirname(current)
    seen, out = set(), []
    for folder in dirs:
        if folder and folder not in seen:
            seen.add(folder)
            out.append(folder)
    return out


def load_env():
    if not load_dotenv:
        return ""
    # .env packed inside the .exe (build_exe_with_env.bat on the Tally PC) comes first.
    bundled = getattr(sys, "_MEIPASS", "")
    if bundled and os.path.exists(os.path.join(bundled, ".env")):
        load_dotenv(os.path.join(bundled, ".env"), override=True)
        return "(inside the exe)"
    for folder in _search_dirs():
        for path in (os.path.join(folder, ".env"), os.path.join(folder, "invoice", ".env")):
            if os.path.exists(path):
                load_dotenv(path, override=True)
                return path
    return ""


LOADED_ENV = load_env()
# Own setting only: the invoice sync's TALLY_SYNC_API_URL may still name the old address.
API_URL = (os.getenv("TALLY_AUDIT_API_URL") or "https://system.lngrp.in").strip().rstrip("/")
TALLY_HOST = os.getenv("TALLY_HOST", "127.0.0.1").strip()
TALLY_TIMEOUT = float(os.getenv("TALLY_READ_TIMEOUT", "120"))


def sync_secret():
    secret = (os.getenv("TALLY_SYNC_SECRET") or os.getenv("TALLY_SYNC_API_SECRET") or "").strip()
    if secret:
        return secret
    # Not in .env: use the same secret the invoice sync uses (kept in one place).
    for folder in _search_dirs():
        engine = os.path.join(folder, "invoice", "invFirm1.py")
        try:
            with open(engine, encoding="utf-8") as handle:
                match = re.search(r'os\.getenv\("TALLY_SYNC_API_SECRET",\s*"([^"]*)"\)', handle.read())
            if match:
                return match.group(1)
        except OSError:
            continue
    return ""


SECRET = sync_secret()


def log(level, message):
    print(f"{datetime.now():%d-%m %H:%M:%S} [{level}] {message}", flush=True)


def api(method, path, payload=None):
    response = requests.request(
        method,
        f"{API_URL}{path}",
        json=payload,
        headers={"x-tally-sync-secret": SECRET, "Content-Type": "application/json"},
        timeout=(15, 120),
    )
    try:
        body = response.json()
    except ValueError:
        if response.status_code < 400:
            content_type = response.headers.get("Content-Type", "unknown")
            raise RuntimeError(
                f"App returned a non-JSON response for {method} {path} "
                f"(HTTP {response.status_code}, content-type {content_type})"
            )
        body = {"error": response.text[:500]}
    if response.status_code >= 400:
        raise RuntimeError(f"App answered HTTP {response.status_code}: {body.get('error') if isinstance(body, dict) else body}")
    return body


def esc(value):
    return (
        str(value or "")
        .replace("&", "&amp;")
        .replace("<", "&lt;")
        .replace(">", "&gt;")
        .replace('"', "&quot;")
    )


def clean_xml(text):
    text = re.sub(r"[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]", "", str(text or ""))
    text = re.sub(r"&#([0-8]|1[0-9]|2[0-9]|3[01]);", "", text)
    text = re.sub(r"&#x0*([0-8BCEF]|1[0-9A-F]);", "", text, flags=re.IGNORECASE)
    return re.sub(r"&(?!amp;|lt;|gt;|quot;|apos;|#\d+;|#x[0-9A-Fa-f]+;)", "&amp;", text)


def sales_vouchers_xml(company, from_date, to_date):
    return f"""<ENVELOPE>
  <HEADER>
    <VERSION>1</VERSION>
    <TALLYREQUEST>Export</TALLYREQUEST>
    <TYPE>Collection</TYPE>
    <ID>LNGRPSalesAudit</ID>
  </HEADER>
  <BODY>
    <DESC>
      <STATICVARIABLES>
        <SVCURRENTCOMPANY>{esc(company)}</SVCURRENTCOMPANY>
        <SVFROMDATE>{from_date:%Y%m%d}</SVFROMDATE>
        <SVTODATE>{to_date:%Y%m%d}</SVTODATE>
        <SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
      </STATICVARIABLES>
      <TDL>
        <TDLMESSAGE>
          <COLLECTION NAME="LNGRPSalesAudit" ISMODIFY="No">
            <TYPE>Voucher</TYPE>
            <FETCH>Date, VoucherNumber, VoucherTypeName, PartyLedgerName, GUID, RemoteID, Amount</FETCH>
            <FETCH>AllLedgerEntries.LedgerName, AllLedgerEntries.Amount, AllLedgerEntries.IsPartyLedger</FETCH>
            <FETCH>LedgerEntries.LedgerName, LedgerEntries.Amount, LedgerEntries.IsPartyLedger</FETCH>
            <FETCH>AllInventoryEntries.StockItemName, AllInventoryEntries.BilledQty, AllInventoryEntries.ActualQty, AllInventoryEntries.Rate, AllInventoryEntries.Amount, AllInventoryEntries.AccountingAllocations.LedgerName, AllInventoryEntries.AccountingAllocations.Amount</FETCH>
            <FETCH>InventoryEntries.StockItemName, InventoryEntries.BilledQty, InventoryEntries.ActualQty, InventoryEntries.Rate, InventoryEntries.Amount</FETCH>
            <FILTER>LNGRPSalesAuditFilter</FILTER>
          </COLLECTION>
          <SYSTEM TYPE="Formulae" NAME="LNGRPSalesAuditFilter">$$IsSales:$VoucherTypeName AND NOT $IsCancelled AND NOT $IsOptional</SYSTEM>
        </TDLMESSAGE>
      </TDL>
    </DESC>
  </BODY>
</ENVELOPE>"""


def to_number(value):
    try:
        return float(str(value or "0").replace(",", "").strip() or 0)
    except ValueError:
        return 0.0


def child_text(node, tag):
    found = node.find(tag)
    return (found.text or "").strip() if found is not None and found.text else ""


def voucher_amount(voucher, party):
    """Grand total = the party ledger's amount (the debit to the customer)."""
    entries = []
    for list_tag in ("ALLLEDGERENTRIES.LIST", "LEDGERENTRIES.LIST"):
        for entry in voucher.findall(list_tag):
            entries.append((child_text(entry, "LEDGERNAME"), to_number(child_text(entry, "AMOUNT")), child_text(entry, "ISPARTYLEDGER").lower() == "yes"))
    party_key = party.strip().upper()
    for name, amount, _ in entries:
        if party_key and name.strip().upper() == party_key:
            return abs(amount)
    for _, amount, is_party in entries:
        if is_party:
            return abs(amount)
    if entries:
        return max(abs(amount) for _, amount, _ in entries)
    return abs(to_number(child_text(voucher, "AMOUNT")))


def leading_number(value):
    """'1,200.00 Nos' -> 1200.0, '12.50/Nos' -> 12.5"""
    match = re.search(r"-?[\d,]*\.?\d+", str(value or ""))
    return to_number(match.group(0)) if match else 0.0


def ledger_kind(name):
    key = (name or "").upper()
    if "CGST" in key:
        return "cgst"
    if "SGST" in key or "UTGST" in key:
        return "sgst"
    if "IGST" in key:
        return "igst"
    if "ROUND" in key:
        return "roundOff"
    if "TCS" in key:
        return "tcs"
    if key.startswith("SALES") or key.startswith("SALE "):
        return "sales"
    return "other"


def voucher_detail(voucher, party):
    """Items and ledger split of a Sales voucher, for the Audit Dashboard reasons.
    Ledger amounts: credit is positive in Tally XML, so these are the sale-side values."""
    items = []
    seen_item_lists = set()
    for list_tag in ("ALLINVENTORYENTRIES.LIST", "INVENTORYENTRIES.LIST"):
        for entry in voucher.findall(list_tag):
            name = child_text(entry, "STOCKITEMNAME")
            if not name:
                continue
            key = (list_tag.startswith("ALL"), name)
            qty = leading_number(child_text(entry, "BILLEDQTY") or child_text(entry, "ACTUALQTY"))
            items.append({
                "name": name,
                "qty": round(abs(qty), 3),
                "rate": round(abs(leading_number(child_text(entry, "RATE"))), 4),
                "amount": round(abs(to_number(child_text(entry, "AMOUNT"))), 2),
                "_list": list_tag,
            })
            seen_item_lists.add(list_tag)
    # Use one list only (both can carry the same lines).
    if "ALLINVENTORYENTRIES.LIST" in seen_item_lists:
        items = [item for item in items if item["_list"] == "ALLINVENTORYENTRIES.LIST"]
    for item in items:
        item.pop("_list", None)

    split = {"sales": 0.0, "cgst": 0.0, "sgst": 0.0, "igst": 0.0, "roundOff": 0.0, "tcs": 0.0, "other": 0.0}
    others = []
    party_key = party.strip().upper()
    ledger_lists = ["ALLLEDGERENTRIES.LIST"] if voucher.findall("ALLLEDGERENTRIES.LIST") else ["LEDGERENTRIES.LIST"]
    for list_tag in ledger_lists:
        for entry in voucher.findall(list_tag):
            name = child_text(entry, "LEDGERNAME")
            amount = to_number(child_text(entry, "AMOUNT"))
            if (party_key and name.strip().upper() == party_key) or child_text(entry, "ISPARTYLEDGER").lower() == "yes":
                continue
            kind = ledger_kind(name)
            split[kind] += amount
            if kind == "other":
                others.append({"name": name, "amount": round(amount, 2)})
    # Invoice-mode vouchers keep the sales ledger inside each item (accounting allocations).
    if abs(split["sales"]) < 0.005:
        for entry in voucher.findall("ALLINVENTORYENTRIES.LIST") or voucher.findall("INVENTORYENTRIES.LIST"):
            for allocation in entry.findall("ACCOUNTINGALLOCATIONS.LIST"):
                split["sales"] += to_number(child_text(allocation, "AMOUNT"))
    if abs(split["sales"]) < 0.005 and items:
        split["sales"] = sum(item["amount"] for item in items)
    split["sales"] = abs(split["sales"])
    detail = {key: round(value, 2) for key, value in split.items()}
    detail["items"] = items
    detail["others"] = others
    return detail


def tally_date(value):
    value = (value or "").strip()
    for fmt in ("%Y%m%d", "%d-%b-%Y", "%d-%b-%y", "%Y-%m-%d"):
        try:
            return datetime.strptime(value, fmt).date()
        except ValueError:
            continue
    return None


def read_sales_vouchers(firm, from_date, to_date):
    url = f"http://{TALLY_HOST}:{firm['tallyPortNo']}"
    response = requests.post(url, data=sales_vouchers_xml(firm["firmName"], from_date, to_date).encode("utf-8"), headers={"Content-Type": "text/xml; charset=utf-8"}, timeout=(10, TALLY_TIMEOUT))
    if response.status_code != 200:
        raise RuntimeError(f"Tally on {url} answered HTTP {response.status_code}")
    text = clean_xml(response.text)
    if "<LINEERROR>" in text.upper():
        raise RuntimeError(f"Tally error: {re.sub(r'<[^>]+>', ' ', text).strip()[:300]}")
    root = ET.fromstring(text)
    vouchers = []
    for voucher in root.iter("VOUCHER"):
        voucher_date = tally_date(child_text(voucher, "DATE"))
        if not voucher_date or voucher_date < from_date or voucher_date > to_date:
            continue
        party = child_text(voucher, "PARTYLEDGERNAME")
        vouchers.append({
            "voucherDate": voucher_date.isoformat(),
            "voucherNo": child_text(voucher, "VOUCHERNUMBER"),
            "voucherType": child_text(voucher, "VOUCHERTYPENAME") or voucher.get("VCHTYPE", ""),
            "partyName": party,
            "amount": round(voucher_amount(voucher, party), 2),
            "guid": child_text(voucher, "GUID") or voucher.get("GUID", ""),
            "remoteId": voucher.get("REMOTEID", "") or child_text(voucher, "REMOTEID"),
            "detail": voucher_detail(voucher, party),
        })
    return vouchers


def firm_matches(firm, wanted):
    wanted = (wanted or "").strip().upper()
    return not wanted or wanted in {str(firm.get(key) or "").strip().upper() for key in ("id", "firmName", "shortName")}


def run_once(days, firm_filter, dry_run):
    to_date = date.today()
    from_date = to_date - timedelta(days=max(1, days) - 1)
    response = api("GET", "/api/tally-sync/sales-audit/firms")
    if not isinstance(response, list) or any(not isinstance(firm, dict) for firm in response):
        raise RuntimeError("App returned an invalid firm list; expected a JSON array of firm objects.")
    firms = [firm for firm in response if firm_matches(firm, firm_filter)]
    if not firms:
        log("WARN", "No firm with a Tally port matched.")
        return False
    computer = socket.gethostname()
    all_ok = True
    for firm in firms:
        label = firm.get("shortName") or firm["firmName"]
        payload = {"firmId": firm["id"], "fromDate": from_date.isoformat(), "toDate": to_date.isoformat(), "computer": computer}
        try:
            vouchers = read_sales_vouchers(firm, from_date, to_date)
        except Exception as exc:  # Tally closed, company not open, etc.
            all_ok = False
            message = f"Could not read Tally ({firm['firmName']}, port {firm['tallyPortNo']}): {exc}"
            log("ERROR", f"{label}: {message}")
            if not dry_run:
                try:
                    api("POST", "/api/tally-sync/sales-audit", {**payload, "error": message})
                except Exception as upload_exc:
                    log("ERROR", f"{label}: could not report the error to the app: {upload_exc}")
            continue
        total = round(sum(v["amount"] for v in vouchers), 2)
        log("TALLY", f"{label}: {len(vouchers)} Sales vouchers {from_date:%d-%m} to {to_date:%d-%m}, total {total:,.2f}")
        if dry_run:
            for voucher in vouchers[:20]:
                log("DRY", f"  {voucher['voucherDate']} {voucher['voucherNo']} {voucher['partyName']} {voucher['amount']:,.2f}")
            continue
        try:
            result = api("POST", "/api/tally-sync/sales-audit", {**payload, "vouchers": vouchers})
            log("OK", f"{label}: uploaded {result.get('saved', 0)} vouchers")
        except Exception as exc:
            all_ok = False
            log("ERROR", f"{label}: upload failed: {exc}")
    return all_ok


def main():
    parser = argparse.ArgumentParser(description="Send Tally Sales vouchers to the Audit Dashboard.")
    parser.add_argument("--days", type=int, default=15, help="how many days back, including today (default 15)")
    parser.add_argument("--firm", default="", help="only this firm (short name, name or id)")
    parser.add_argument("--watch", action="store_true", help="keep running")
    parser.add_argument("--interval", type=float, default=15, help="minutes between runs with --watch (default 15)")
    parser.add_argument("--dry-run", action="store_true", help="read Tally and print; upload nothing")
    args = parser.parse_args()
    # The .exe opened by double-click (no options) keeps running every 15 minutes.
    if getattr(sys, "frozen", False) and len(sys.argv) == 1:
        args.watch = True

    if not SECRET:
        log("ERROR", "TALLY_SYNC_SECRET is not set (.env) and could not be read from ../invoice/invFirm1.py.")
        sys.exit(2)
    log("INFO", f"App: {API_URL} | Tally host: {TALLY_HOST} | settings: {LOADED_ENV or '(no .env)'}")

    while True:
        try:
            ok = run_once(args.days, args.firm, args.dry_run)
        except Exception as exc:
            ok = False
            log("ERROR", f"Run failed: {exc}")
        if not args.watch:
            sys.exit(0 if ok else 1)
        time.sleep(max(1.0, args.interval) * 60)


if __name__ == "__main__":
    main()
