# Sundry Creditor sync (vendors → Tally ledgers)

Creates every active vendor from the app (Vendors master) as a ledger in each Tally port **9001, 9002, 9003, 9004**.

| Situation in that Tally company | Result saved in the app |
|---|---|
| Ledger with the same name already exists (or same GSTIN under another name) | **Successful** – "Already in Tally" |
| Not there → ledger created under the vendor's Tally Group | **Successful** – "Created" |
| Tally Group missing in that company | **Failed** – "Group '…' not in this Tally company" |
| Tally not open on that port | **Failed** – "Tally not reachable on port …" |
| Tally rejects the ledger | **Failed** – Tally's own error text |

- **Create only.** Existing ledgers are never altered or deleted.
- Vendors already **Successful** on a port are skipped next time; Failed and new vendors are tried again.
- One database connection per run.
- Ledger details sent: name, group, address, district, state, PIN, country India, GST registration type, GSTIN, PAN, contact person, phone, email. Opening balance and bank details are **not** sent.

The status is stored in table `supplier_tally_sync` and shown in the app on **Vendors / Approved Vendors / Unapproved Vendors** as columns *Tally 9001 … Tally 9004*, with a **Tally Sync** filter (Successful in all ports / Pending in a port / Failed in a port). Hover a cell to see the remark and time.

## Run (on the Tally PC, with each Tally company open on its port)

```
pip install mysql-connector-python requests
python sundry_creditor_sync.py --dry-run      # first: check only, nothing created or saved
python sundry_creditor_sync.py                # create missing ledgers in all 4 ports
python sundry_creditor_sync.py --ports 9001   # only one port
python sundry_creditor_sync.py --loop 900     # keep running, every 15 minutes
```

Log file: `sundry_creditor_sync.log` next to the script.
