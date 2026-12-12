# Sales Audit sync (Audit Dashboard → Sales)

Reads the **Sales vouchers** of the last 15 days from each firm's Tally company
(Unit-1, Unit-2, LNKI — port from `firms.tallyPortNo`) and sends them to the app.
The Audit Dashboard compares them with the app's sale invoices, day-wise and invoice-wise.

Run it on the Tally PC (Tally open with all three companies loaded).

**Windows .exe (no Python needed):** `exe\LNGRP_Sales_Audit_Sync.exe` — double-click it and it keeps
running every 15 minutes (options like `--dry-run`, `--days 30`, `--firm LNKI` work from a command prompt).
GitHub builds it again whenever `sales_audit_sync.py` changes (Actions → "Build Tally Audit exe").
Keep the `TallyAudit` folder inside `TallyCodes` (next to `invoice`) so it finds the same settings.

**exe with the .env inside:** run `build_exe_with_env.bat` on the Tally PC (needs Python once). It packs
`TallyAudit\.env` (or `TallyCodes\invoice\.env`) into `exe_local\LNGRP_Sales_Audit_Sync.exe`, which then
runs from any folder. This exe is made only on the PC and never goes to GitHub (the repository is public).

With Python:

```
run_sales_audit_sync.bat                # keeps running, every 15 minutes
python sales_audit_sync.py              # once
python sales_audit_sync.py --dry-run    # read Tally and print, upload nothing
python sales_audit_sync.py --days 30    # longer window
python sales_audit_sync.py --firm LNKI  # one firm
```

- Every Sales-type voucher (not cancelled, not optional) is read; value = the party ledger amount (grand total).
- Each run replaces that firm's vouchers for those dates, so edits/deletions in Tally show up on the next run.
- If Tally can't be read, the error shows on the Audit Dashboard and the last figures stay.
- Defaults to `https://system.lngrp.in`; `TALLY_AUDIT_API_URL` and `TALLY_SYNC_SECRET` can be set in `.env`
  (same secret as the invoice sync). Needs `requests` (`python-dotenv` optional). Set `TALLY_HOST` if Tally
  runs on another computer.

Matching in the app: hidden REMOTEID `LNGRP-INV-<invoice id>` → Tally GUID (`invoices.tallyInvId`) →
Tally number (`invoices.tallyInvNo`).
