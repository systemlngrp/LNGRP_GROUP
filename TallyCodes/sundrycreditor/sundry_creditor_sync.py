"""Create the app's vendors (Sundry Creditors) as ledgers in every Tally port.

For each active vendor in the app and each Tally port (9001, 9002, 9003, 9004):
  * ledger already in that Tally company (same name, or same GSTIN)
        -> Successful  "Already in Tally"
  * not there -> ledger is created under the vendor's Tally Group
        -> Successful  "Created"      (or Failed + Tally's reason)
  * port not reachable / group missing in that company
        -> Failed with the reason

The result is saved in the app table `supplier_tally_sync` (one row per vendor
per port), which the Vendors pages show as the 9001/9002/9003/9004 columns.

Create only: existing ledgers in Tally are never altered or deleted.
Vendors already Successful on a port are not sent again.

Usage:
  python sundry_creditor_sync.py              # run once, all ports
  python sundry_creditor_sync.py --ports 9001 9003
  python sundry_creditor_sync.py --loop 300   # repeat every 300 seconds
  python sundry_creditor_sync.py --dry-run    # check only, nothing created / saved
"""
from __future__ import annotations

import argparse
import logging
import os
import re
import sys
import time
import xml.etree.ElementTree as ET
from datetime import datetime
from pathlib import Path
from typing import Any

try:
    import mysql.connector
except ImportError:  # pragma: no cover
    print(f'Missing dependency. Run: "{sys.executable}" -m pip install mysql-connector-python requests')
    raise SystemExit(1)
try:
    import requests
    from requests import exceptions as requests_exceptions
except ImportError:  # pragma: no cover
    print(f'Missing dependency. Run: "{sys.executable}" -m pip install requests')
    raise SystemExit(1)

BASE_DIR = Path(sys.executable).resolve().parent if getattr(sys, "frozen", False) else Path(__file__).resolve().parent
LOG_FILE = BASE_DIR / "sundry_creditor_sync.log"
DEFAULT_PORTS = (9001, 9002, 9003, 9004)
SYNC_TABLE = "supplier_tally_sync"


def setup_logger() -> logging.Logger:
    logger = logging.getLogger("sundry_creditor_sync")
    if logger.handlers:
        return logger
    logger.setLevel(logging.INFO)
    fmt = logging.Formatter("%(asctime)s | %(levelname)s | %(message)s")
    for handler in (logging.FileHandler(LOG_FILE, encoding="utf-8"), logging.StreamHandler()):
        handler.setFormatter(fmt)
        logger.addHandler(handler)
    logger.propagate = False
    return logger


LOGGER = setup_logger()


def load_env_file() -> None:
    explicit = os.getenv("LNPI_ENV_FILE")
    candidates = [Path(explicit).expanduser() if explicit else None, Path.cwd() / ".env", BASE_DIR / ".env", BASE_DIR.parent / ".env", BASE_DIR.parent.parent / ".env"]
    env_path = next((p for p in candidates if p and p.is_file()), None)
    if not env_path:
        return
    for raw in env_path.read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        key, value = key.strip(), value.strip().strip('"').strip("'")
        if key and key not in os.environ:
            os.environ[key] = value


load_env_file()

# Same connection settings as the other TallyCodes scripts (directmrr, debitnote).
DB_CONFIG = {
    "host": os.getenv("DB_HOST") or os.getenv("LNPI_DB_HOST", "193.203.184.152"),
    "user": os.getenv("DB_USER") or os.getenv("LNPI_DB_USER", "u380633007_lnpidata"),
    "password": os.getenv("DB_PASSWORD") or os.getenv("LNPI_DB_PASSWORD", "!Office1@"),
    "database": os.getenv("DB_NAME") or os.getenv("LNPI_DB_NAME", "u380633007_lnpidata"),
    "port": int(os.getenv("DB_PORT") or os.getenv("LNPI_DB_PORT", "3306")),
    "use_pure": True,
}
TALLY_HOST = os.getenv("TALLY_HOST", "127.0.0.1")
REQUEST_TIMEOUT = (float(os.getenv("TALLY_CONNECT_TIMEOUT", "5")), float(os.getenv("TALLY_READ_TIMEOUT", "120")))
DEFAULT_GROUP = "Sundry Creditors"


# ---------------------------------------------------------------- helpers

def esc(value: Any) -> str:
    return (str(value or "").replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
            .replace('"', "&quot;").replace("'", "&apos;"))


def norm(value: Any) -> str:
    """Compare names the way people see them: case, spaces and punctuation ignored."""
    return re.sub(r"[^A-Z0-9]", "", str(value or "").upper())


def clean_xml(text: str) -> str:
    # Tally sometimes returns control characters that break the XML parser.
    text = re.sub(r"&#(?:[0-8]|1[1-2]|1[4-9]|2[0-9]|3[01]);", "", text)
    return re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f]", "", text)


def tally_post(port: int, xml: str) -> str:
    url = f"http://{TALLY_HOST}:{port}"
    response = requests.post(url, data=xml.encode("utf-8"), headers={"Content-Type": "text/xml; charset=utf-8"}, timeout=REQUEST_TIMEOUT)
    response.raise_for_status()
    return response.content.decode("utf-8", errors="replace")


def export_collection(port: int, tally_type: str, fetch: str) -> list[ET.Element]:
    xml = f"""<ENVELOPE>
  <HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>LNGRP{tally_type}List</ID></HEADER>
  <BODY><DESC>
    <STATICVARIABLES><SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT></STATICVARIABLES>
    <TDL><TDLMESSAGE>
      <COLLECTION NAME="LNGRP{tally_type}List" ISMODIFY="No"><TYPE>{tally_type}</TYPE><FETCH>{fetch}</FETCH></COLLECTION>
    </TDLMESSAGE></TDL>
  </DESC></BODY>
</ENVELOPE>"""
    root = ET.fromstring(clean_xml(tally_post(port, xml)))
    return list(root.iter(tally_type.upper()))


def element_name(element: ET.Element) -> str:
    return (element.get("NAME") or element.findtext("NAME") or "").strip()


def tally_reason(response_text: str) -> str:
    for pattern in (r"<LINEERROR>(.*?)</LINEERROR>", r"<ERRORS>(.*?)</ERRORS>"):
        match = re.search(pattern, response_text, re.S)
        if match and match.group(1).strip() not in ("", "0"):
            return re.sub(r"\s+", " ", match.group(1)).strip()
    return "Tally did not create the ledger"


# ---------------------------------------------------------------- database

def db_connect():
    return mysql.connector.connect(**DB_CONFIG)


def ensure_sync_table(conn) -> None:
    cur = conn.cursor()
    cur.execute(f"""CREATE TABLE IF NOT EXISTS `{SYNC_TABLE}` (
        supplierId VARCHAR(64) NOT NULL,
        port VARCHAR(8) NOT NULL,
        status VARCHAR(20) NOT NULL,
        remark VARCHAR(500) NULL,
        tallyLedgerName VARCHAR(255) NULL,
        syncedAt VARCHAR(40) NULL,
        PRIMARY KEY (supplierId, port)
    )""")
    conn.commit()
    cur.close()


def load_vendors(conn) -> list[dict[str, Any]]:
    cur = conn.cursor(dictionary=True)
    cur.execute("""SELECT s.id, s.name, s.contactPerson, s.contactNumber, s.email, s.gstNo, s.gstRegistrationType,
                          s.district, s.pinCode, s.address, s.tallyGroup, s.panNo, st.name AS stateName
                   FROM suppliers s LEFT JOIN states st ON st.id = s.stateId
                   WHERE COALESCE(s.active, 'Yes') IN ('Yes', '1', 'true') AND TRIM(COALESCE(s.name, '')) <> ''""")
    rows = cur.fetchall()
    cur.close()
    return rows


def load_successful(conn) -> set[tuple[str, str]]:
    cur = conn.cursor()
    cur.execute(f"SELECT supplierId, port FROM `{SYNC_TABLE}` WHERE status = 'Successful'")
    done = {(str(a), str(b)) for a, b in cur.fetchall()}
    cur.close()
    return done


def save_results(conn, results: list[tuple]) -> None:
    if not results:
        return
    cur = conn.cursor()
    cur.executemany(
        f"""INSERT INTO `{SYNC_TABLE}` (supplierId, port, status, remark, tallyLedgerName, syncedAt)
            VALUES (%s, %s, %s, %s, %s, %s)
            ON DUPLICATE KEY UPDATE status = VALUES(status), remark = VALUES(remark),
                                    tallyLedgerName = VALUES(tallyLedgerName), syncedAt = VALUES(syncedAt)""",
        results,
    )
    conn.commit()
    cur.close()


# ---------------------------------------------------------------- ledger xml

def ledger_xml(vendor: dict[str, Any], group: str) -> str:
    name = str(vendor["name"]).strip()
    gstin = str(vendor.get("gstNo") or "").strip().upper()
    reg_type = str(vendor.get("gstRegistrationType") or "").strip() or ("Regular" if gstin else "Unregistered")
    address_lines = [part.strip() for part in re.split(r"[\r\n]+", str(vendor.get("address") or "")) if part.strip()]
    if vendor.get("district"):
        address_lines.append(str(vendor["district"]).strip())
    address_xml = "".join(f"<ADDRESS>{esc(line)}</ADDRESS>" for line in address_lines[:5])
    optional = {
        "LEDSTATENAME": vendor.get("stateName"),
        "PINCODE": vendor.get("pinCode"),
        "PARTYGSTIN": gstin,
        "INCOMETAXNUMBER": vendor.get("panNo"),
        "LEDGERCONTACT": vendor.get("contactPerson"),
        "LEDGERPHONE": vendor.get("contactNumber"),
        "EMAIL": vendor.get("email"),
    }
    optional_xml = "".join(f"<{tag}>{esc(str(value).strip())}</{tag}>" for tag, value in optional.items() if str(value or "").strip())
    return f"""<ENVELOPE>
  <HEADER><TALLYREQUEST>Import Data</TALLYREQUEST></HEADER>
  <BODY><IMPORTDATA>
    <REQUESTDESC><REPORTNAME>All Masters</REPORTNAME></REQUESTDESC>
    <REQUESTDATA><TALLYMESSAGE xmlns:UDF="TallyUDF">
      <LEDGER NAME="{esc(name)}" ACTION="Create">
        <NAME.LIST><NAME>{esc(name)}</NAME></NAME.LIST>
        <PARENT>{esc(group)}</PARENT>
        <ISBILLWISEON>Yes</ISBILLWISEON>
        <AFFECTSSTOCK>No</AFFECTSSTOCK>
        {f"<ADDRESS.LIST>{address_xml}</ADDRESS.LIST>" if address_xml else ""}
        <COUNTRYNAME>India</COUNTRYNAME>
        <GSTREGISTRATIONTYPE>{esc(reg_type)}</GSTREGISTRATIONTYPE>
        {optional_xml}
      </LEDGER>
    </TALLYMESSAGE></REQUESTDATA>
  </IMPORTDATA></BODY>
</ENVELOPE>"""


# ---------------------------------------------------------------- sync

def now_text() -> str:
    return datetime.now().strftime("%Y-%m-%d %H:%M:%S")


def sync_port(port: int, vendors: list[dict[str, Any]], done: set[tuple[str, str]], dry_run: bool) -> list[tuple]:
    pending = [v for v in vendors if (str(v["id"]), str(port)) not in done]
    if not pending:
        LOGGER.info("Port %s: nothing pending", port)
        return []
    stamp = now_text()
    try:
        ledgers = export_collection(port, "Ledger", "NAME,PARENT,PARTYGSTIN")
        groups = export_collection(port, "Group", "NAME")
    except (requests_exceptions.RequestException, ET.ParseError) as error:
        reason = f"Tally not reachable on port {port} (open Tally and the company)"
        LOGGER.warning("Port %s: %s - %s", port, reason, error)
        return [(str(v["id"]), str(port), "Failed", reason, None, stamp) for v in pending]

    by_name = {norm(element_name(l)): element_name(l) for l in ledgers if element_name(l)}
    by_gstin: dict[str, str] = {}
    for ledger in ledgers:
        gstin = (ledger.findtext("PARTYGSTIN") or "").strip().upper()
        if gstin and element_name(ledger):
            by_gstin.setdefault(gstin, element_name(ledger))
    group_names = {norm(element_name(g)): element_name(g) for g in groups if element_name(g)}
    LOGGER.info("Port %s: %s ledgers, %s groups in Tally; %s vendors to check", port, len(ledgers), len(groups), len(pending))

    results: list[tuple] = []
    created = existing = failed = 0
    for vendor in pending:
        vendor_id, name = str(vendor["id"]), str(vendor["name"]).strip()
        gstin = str(vendor.get("gstNo") or "").strip().upper()
        found = by_name.get(norm(name)) or (by_gstin.get(gstin) if gstin else None)
        if found:
            existing += 1
            remark = "Already in Tally" if norm(found) == norm(name) else f"Already in Tally as '{found}' (same GSTIN)"
            results.append((vendor_id, str(port), "Successful", remark, found, stamp))
            continue
        wanted_group = str(vendor.get("tallyGroup") or "").strip() or DEFAULT_GROUP
        group = group_names.get(norm(wanted_group))
        if not group:
            failed += 1
            results.append((vendor_id, str(port), "Failed", f"Group '{wanted_group}' not in this Tally company", None, stamp))
            continue
        if dry_run:
            results.append((vendor_id, str(port), "Pending", f"Will be created under '{group}'", None, stamp))
            continue
        try:
            response = tally_post(port, ledger_xml(vendor, group))
        except requests_exceptions.RequestException as error:
            failed += 1
            results.append((vendor_id, str(port), "Failed", f"Tally stopped responding on port {port}: {error}"[:500], None, stamp))
            continue
        if "<CREATED>1</CREATED>" in response:
            created += 1
            by_name[norm(name)] = name
            if gstin:
                by_gstin.setdefault(gstin, name)
            results.append((vendor_id, str(port), "Successful", "Created", name, stamp))
        else:
            failed += 1
            results.append((vendor_id, str(port), "Failed", tally_reason(response)[:500], None, stamp))
    LOGGER.info("Port %s: created %s, already in Tally %s, failed %s", port, created, existing, failed)
    return results


def run_once(ports: list[int], dry_run: bool) -> None:
    conn = db_connect()  # one connection for the whole run
    try:
        if not dry_run:
            ensure_sync_table(conn)
        vendors = load_vendors(conn)
        try:
            done = load_successful(conn)
        except mysql.connector.Error:
            done = set()
        LOGGER.info("Active vendors in app: %s", len(vendors))
        for port in ports:
            results = sync_port(port, vendors, done, dry_run)
            if dry_run:
                summary: dict[str, int] = {}
                for row in results:
                    summary[row[2] + " - " + row[3].split("'")[0].strip()] = summary.get(row[2] + " - " + row[3].split("'")[0].strip(), 0) + 1
                LOGGER.info("Port %s dry run: %s", port, summary)
            else:
                save_results(conn, results)
    finally:
        conn.close()


def main() -> None:
    parser = argparse.ArgumentParser(description="Create app vendors as Sundry Creditor ledgers in Tally ports 9001-9004.")
    parser.add_argument("--ports", nargs="+", type=int, default=list(DEFAULT_PORTS))
    parser.add_argument("--loop", type=int, default=0, help="Repeat every N seconds (0 = run once)")
    parser.add_argument("--dry-run", action="store_true", help="Only check; create nothing in Tally, save nothing")
    args = parser.parse_args()
    while True:
        try:
            run_once(args.ports, args.dry_run)
        except mysql.connector.Error as error:
            LOGGER.error("Database error: %s", error)
        if not args.loop:
            break
        time.sleep(max(60, args.loop))


if __name__ == "__main__":
    main()
