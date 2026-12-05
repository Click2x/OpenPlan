@echo off
cd /d "%~dp0"
set "HS_HOME=%CD%\%~1"
echo OpenPlan server. Home folder: %HS_HOME%
call npm run dev -- --port %~2 --strictPort
echo.
echo The server stopped. Read the message above.
