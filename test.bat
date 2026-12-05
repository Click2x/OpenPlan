@echo off
cd /d "%~dp0"
if not exist "setup.ps1" powershell -NoProfile -Command "Invoke-WebRequest -UseBasicParsing https://raw.githubusercontent.com/Click2x/OpenPlan/main/setup.ps1 -OutFile setup.ps1"
if not exist "setup.ps1" echo Could not download setup.ps1. Check your internet connection.
if exist "setup.ps1" powershell -NoProfile -ExecutionPolicy Bypass -File setup.ps1 %*
echo.
pause
