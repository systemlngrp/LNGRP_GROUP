@echo off
REM Posts approved bank receipts to Tally, every minute. Keep this window and Tally open.
cd /d "%~dp0"
python receipt_sync.py --post --watch %*
pause
