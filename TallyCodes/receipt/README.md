# Bank receipts to Tally

Posts the money approved in the app (Receipts, Bank Receipt Approval) to Tally as Receipt vouchers. One bank line is one voucher.

## Before the first run

1. In the app, Bank Master: fill the Tally ledger of each bank account and the TDS ledger of each firm, spelled as in Tally.
2. Each firm needs its Tally port in the app (Firms), and Tally must be open with that company.
3. Python with `requests` and `python-dotenv`, as for the other scripts. The sync secret is the same as the invoice sync's.

## Use

- `test_receipts.bat`: shows every voucher it would post. Changes nothing in Tally or in the app. Always do this first.
- `run_receipts.bat`: posts, and looks again every minute. Keep the window open.
- First real posting of one firm only, once: `python receipt_sync.py --post --firm LNKI`

## What it leaves alone

- Lines marked "Don't post to Tally" in the app.
- Same cheque or UTR no. and amount in Tally: marked Already in Tally.
- Same UTR with another amount, or same bank, date and amount with no UTR to tell them apart: marked Possible duplicate. The accountant decides in the app.
- Credit notes: they are in Tally already.
- Deductions without a credit note: the invoice stays open for that amount, unless `DEDUCTION_LEDGERS` at the top of `receipt_sync.py` names a ledger.

What cannot be posted (a missing ledger, an invoice that is not an open bill) is shown on the line in Pending Tally Posting, with Try again.

`posted_receipts.json` is this computer's own list of what it posted. Do not delete it: it guards against posting twice.

Tests: `python -m unittest test_receipt_sync` (touches nothing real).
