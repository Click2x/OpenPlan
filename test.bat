@echo off
setlocal enableextensions enabledelayedexpansion
cd /d "%~dp0"
title OpenPlan setup

rem ================================================================
rem  OpenPlan: one-click setup and launch (Windows 10/11)
rem    test.bat                 use homes\demo-rental if present, else homes\sample
rem    test.bat homes\mine      use this home folder
rem    test.bat /noclaude       skip installing Claude Code
rem    test.bat /tests          run the test suite after installing
rem ================================================================

set "HOMEDIR="
set "NOCLAUDE="
set "RUNTESTS="
:args
if "%~1"=="" goto argsdone
if /i "%~1"=="/noclaude" (set "NOCLAUDE=1") else if /i "%~1"=="/tests" (set "RUNTESTS=1") else (set "HOMEDIR=%~1")
shift
goto args
:argsdone
if not defined HOMEDIR (
  if exist "homes\demo-rental\home.json" (set "HOMEDIR=homes\demo-rental") else (set "HOMEDIR=homes\sample")
)
if not exist "%HOMEDIR%\home.json" (
  echo [!] "%HOMEDIR%\home.json" not found.
  if /i "%HOMEDIR%"=="homes\sample" echo     Run: npm run sample   (after setup) to create it.
)
set "PORT=5173"

echo.
echo === 1/5  Node.js ===
call :needNode
if errorlevel 1 goto :fail

echo.
echo === 2/5  Project packages ===
call npm install --no-fund --no-audit
if errorlevel 1 (echo [X] npm install failed. Check your internet connection and run test.bat again.& goto :fail)
if not exist "%HOMEDIR%\home.json" if /i "%HOMEDIR%"=="homes\sample" call npm run sample

echo.
echo === 3/5  Claude Code ===
if defined NOCLAUDE (
  echo Skipped.
) else (
  where claude >nul 2>nul
  if errorlevel 1 (
    echo Installing Claude Code...
    call npm install -g @anthropic-ai/claude-code
    set "PATH=!PATH!;%AppData%\npm"
    where claude >nul 2>nul
    if errorlevel 1 (echo [!] Claude Code did not install. You can still use the app: use the "Add with AI" button.) else (echo Claude Code installed.)
  ) else (echo Already installed.)
)

echo.
echo === 4/5  Connect Claude Code to OpenPlan ===
set "HSJSON=%HOMEDIR:\=/%"
(
  echo {
  echo   "mcpServers": {
  echo     "openplan": {
  echo       "command": "npx",
  echo       "args": ["tsx", "src/mcp/server.ts"],
  echo       "env": { "HS_HOME": "%HSJSON%" }
  echo     }
  echo   }
  echo }
) > ".mcp.json"
echo Wrote .mcp.json  (home folder: %HOMEDIR%)

if defined RUNTESTS (
  echo.
  echo === Tests ===
  call npm test
)

echo.
echo === 5/5  Starting OpenPlan ===
set "HS_HOME=%CD%\%HOMEDIR%"
start "OpenPlan server (close this window to stop)" cmd /k "cd /d "%~dp0" && set HS_HOME=%CD%\%HOMEDIR%&& npm run dev -- --port %PORT% --strictPort"
echo Waiting for the server...
set /a tries=0
:wait
set /a tries+=1
timeout /t 1 /nobreak >nul
powershell -NoProfile -Command "try{(Invoke-WebRequest -UseBasicParsing http://127.0.0.1:%PORT%/ -TimeoutSec 2).StatusCode}catch{exit 1}" >nul 2>nul
if errorlevel 1 if !tries! lss 40 goto wait
start "" "http://127.0.0.1:%PORT%"

echo.
echo ================================================================
echo  OpenPlan is running:  http://127.0.0.1:%PORT%
echo  Home folder:             %HOMEDIR%
echo.
echo  WITH Claude Code (it edits the app live):
echo    1. Open a new terminal in this folder:  %CD%
echo    2. Run:  claude      (sign in the first time)
echo    3. Approve the "openplan" tools when asked.
echo    4. Say: "Follow playbook/INTAKE.md and build my home from my sketches."
echo       Watch the browser update as it works.
echo.
echo  WITHOUT a local agent (any chat assistant, any device):
echo    Click "Add with AI" in the app, copy the instructions into your
echo    assistant with your photos, then paste its reply back and Apply.
echo ================================================================
echo.
pause
exit /b 0

:needNode
set "NEEDNODE="
where node >nul 2>nul
if errorlevel 1 (set "NEEDNODE=1") else (
  for /f %%v in ('node -p "process.versions.node.split('.')[0]"') do set "NODEMAJOR=%%v"
  if !NODEMAJOR! lss 20 set "NEEDNODE=1"
)
if not defined NEEDNODE (
  for /f %%v in ('node -v') do echo Node %%v found.
  exit /b 0
)
echo Node.js 20 or newer is required. Installing with winget...
where winget >nul 2>nul
if errorlevel 1 goto :nodemanual
winget install OpenJS.NodeJS.LTS --silent --accept-package-agreements --accept-source-agreements
set "PATH=%PATH%;%ProgramFiles%\nodejs"
where node >nul 2>nul
if errorlevel 1 goto :nodemanual
for /f %%v in ('node -v') do echo Node %%v installed.
exit /b 0
:nodemanual
echo [X] Could not install Node.js automatically.
echo     Install the LTS version from https://nodejs.org , then run test.bat again.
exit /b 1

:fail
echo.
echo Setup stopped. Fix the problem above and run test.bat again.
pause
exit /b 1
