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

call :main %*
echo.
echo Finished. This window stays open so you can read the messages above.
pause
exit /b

:main
if exist "package.json" goto haveproject
echo.
echo === 0/5  Downloading OpenPlan ===
set "TARGET=%CD%\OpenPlan"
if exist "%TARGET%\package.json" goto enterproject
powershell -NoProfile -Command "try { Invoke-WebRequest -UseBasicParsing https://github.com/Click2x/OpenPlan/archive/refs/heads/main.zip -OutFile $env:TEMP\openplan.zip; if (Test-Path $env:TEMP\openplan-x) { Remove-Item -Recurse -Force $env:TEMP\openplan-x }; Expand-Archive -Force $env:TEMP\openplan.zip $env:TEMP\openplan-x; Move-Item $env:TEMP\openplan-x\OpenPlan-main '%TARGET%'; exit 0 } catch { Write-Host $_.Exception.Message; exit 1 }"
if errorlevel 1 goto dlfail
:enterproject
cd /d "%TARGET%"
echo Project is in %CD%
goto haveproject
:dlfail
echo [X] Could not download OpenPlan from github.com/Click2x/OpenPlan. Check your internet connection.
goto fail
:haveproject
if exist "serve.bat" goto haveserve
> "serve.bat" echo @echo off
>> "serve.bat" echo cd /d "%%~dp0"
>> "serve.bat" echo set "HS_HOME=%%CD%%\%%~1"
>> "serve.bat" echo echo OpenPlan server. Home folder: %%HS_HOME%%
>> "serve.bat" echo call npm run dev -- --port %%~2 --strictPort
>> "serve.bat" echo echo The server stopped. Read the message above.
:haveserve
set "HOMEDIR="
set "NOCLAUDE="
set "RUNTESTS="
:args
if "%~1"=="" goto argsdone
if /i "%~1"=="/noclaude" set "NOCLAUDE=1"& goto nextarg
if /i "%~1"=="/tests" set "RUNTESTS=1"& goto nextarg
set "HOMEDIR=%~1"
:nextarg
shift
goto args
:argsdone
if defined HOMEDIR goto havehome
set "HOMEDIR=homes\sample"
if exist "homes\demo-rental\home.json" set "HOMEDIR=homes\demo-rental"
:havehome
set "PORT=5173"

echo.
echo === 1/5  Node.js ===
where node >nul 2>nul
if errorlevel 1 goto installnode
for /f "tokens=1 delims=." %%v in ('node -v') do set "NODEMAJOR=%%v"
set "NODEMAJOR=%NODEMAJOR:v=%"
if %NODEMAJOR% LSS 20 goto installnode
echo Node %NODEMAJOR% found.
goto nodeok
:installnode
echo Node.js 20 or newer is needed. Installing with winget...
where winget >nul 2>nul
if errorlevel 1 goto nodemanual
winget install OpenJS.NodeJS.LTS --silent --accept-package-agreements --accept-source-agreements
set "PATH=%PATH%;%ProgramFiles%\nodejs"
where node >nul 2>nul
if errorlevel 1 goto nodemanual
echo Node installed.
goto nodeok
:nodemanual
echo [X] Could not install Node.js automatically.
echo     Install the LTS version from https://nodejs.org then run test.bat again.
goto fail
:nodeok

echo.
echo === 2/5  Project packages ===
call npm install --no-fund --no-audit
if errorlevel 1 goto npmfail
if exist "%HOMEDIR%\home.json" goto havejson
if /i "%HOMEDIR%"=="homes\sample" call npm run sample
:havejson
if not exist "%HOMEDIR%\home.json" echo [!] %HOMEDIR%\home.json not found. The app will start empty.
goto claudestep
:npmfail
echo [X] npm install failed. Check your internet connection and run test.bat again.
goto fail

:claudestep
echo.
echo === 3/5  Claude Code ===
if defined NOCLAUDE goto claudeskip
where claude >nul 2>nul
if not errorlevel 1 goto claudehave
echo Installing Claude Code...
call npm install -g @anthropic-ai/claude-code
set "PATH=%PATH%;%AppData%\npm"
where claude >nul 2>nul
if errorlevel 1 goto claudefail
echo Claude Code installed.
goto mcpstep
:claudehave
echo Already installed.
goto mcpstep
:claudeskip
echo Skipped.
goto mcpstep
:claudefail
echo [!] Claude Code did not install. You can still use the app: click Add with AI inside it.

:mcpstep
echo.
echo === 4/5  Connect Claude Code to OpenPlan ===
set "HSJSON=%HOMEDIR:\=/%"
> ".mcp.json" echo {
>> ".mcp.json" echo   "mcpServers": {
>> ".mcp.json" echo     "openplan": {
>> ".mcp.json" echo       "command": "npx",
>> ".mcp.json" echo       "args": ["tsx", "src/mcp/server.ts"],
>> ".mcp.json" echo       "env": { "HS_HOME": "%HSJSON%" }
>> ".mcp.json" echo     }
>> ".mcp.json" echo   }
>> ".mcp.json" echo }
echo Wrote .mcp.json for home folder %HOMEDIR%

if not defined RUNTESTS goto startstep
echo.
echo === Tests ===
call npm test

:startstep
echo.
echo === 5/5  Starting OpenPlan ===
start "OpenPlan server - close this window to stop" cmd /k call "%CD%\serve.bat" "%HOMEDIR%" %PORT%
echo Waiting for the server...
set /a tries=0
:waitloop
set /a tries+=1
timeout /t 1 /nobreak >nul
powershell -NoProfile -Command "try { $null = Invoke-WebRequest -UseBasicParsing http://127.0.0.1:%PORT%/ -TimeoutSec 2; exit 0 } catch { exit 1 }"
if not errorlevel 1 goto serverup
if %tries% LSS 40 goto waitloop
echo [!] The server did not answer. Look at the OpenPlan server window for the error.
goto fail
:serverup
start "" "http://127.0.0.1:%PORT%"

echo.
echo ================================================================
echo  OpenPlan is running at http://127.0.0.1:%PORT%
echo  Home folder: %HOMEDIR%
echo.
echo  WITH Claude Code, which edits the app live:
echo    1. Open a new terminal in this folder.
echo    2. Run: claude   and sign in the first time.
echo    3. Approve the openplan tools when asked.
echo    4. Say: Follow playbook/INTAKE.md and build my home from my sketches.
echo.
echo  WITHOUT a local agent, using any chat assistant on any device:
echo    Click Add with AI in the app, copy the instructions into your
echo    assistant with your photos, then paste its reply back and Apply.
echo ================================================================
exit /b 0

:fail
echo.
echo Setup stopped. Fix the problem above and run test.bat again.
exit /b 1
