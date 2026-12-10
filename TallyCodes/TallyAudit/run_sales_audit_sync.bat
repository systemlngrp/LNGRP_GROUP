@echo off
REM Audit Dashboard - Sales: reads Tally Sales vouchers (last 15 days) every 15 minutes.
cd /d "%~dp0"
python sales_audit_sync.py --watch %*
pause
