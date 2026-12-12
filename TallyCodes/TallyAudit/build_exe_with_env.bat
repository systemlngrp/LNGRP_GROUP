@echo off
REM Builds LNGRP_Sales_Audit_Sync.exe WITH your .env packed inside it (run on the Tally PC).
REM The .env is never uploaded to GitHub (the repository is public), so this exe is made here.
REM Uses TallyAudit\.env if present, else TallyCodes\invoice\.env.
REM Result: TallyAudit\exe_local\LNGRP_Sales_Audit_Sync.exe
cd /d "%~dp0"
set "ENVFILE=%~dp0.env"
if not exist "%ENVFILE%" set "ENVFILE=%~dp0..\invoice\.env"
if not exist "%ENVFILE%" (
  echo No .env found in TallyAudit or TallyCodes\invoice. Create one with TALLY_SYNC_SECRET=... and try again.
  pause
  exit /b 1
)
echo Using settings from %ENVFILE%
python -m pip install --upgrade pyinstaller requests python-dotenv
if errorlevel 1 goto :fail
python -m PyInstaller --onefile --console --clean --name LNGRP_Sales_Audit_Sync --distpath exe_local --workpath "%TEMP%\lngrp_sales_audit_build" --specpath "%TEMP%\lngrp_sales_audit_build" --add-data "%ENVFILE%;." sales_audit_sync.py
if errorlevel 1 goto :fail
echo.
echo Done: %~dp0exe_local\LNGRP_Sales_Audit_Sync.exe  (your .env is inside it)
pause
exit /b 0
:fail
echo Build failed.
pause
exit /b 1
