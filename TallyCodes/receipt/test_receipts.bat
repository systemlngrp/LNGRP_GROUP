@echo off
REM TEST: shows what would be posted to Tally. Changes nothing.
cd /d "%~dp0"
python receipt_sync.py %*
pause
