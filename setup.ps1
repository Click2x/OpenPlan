# OpenPlan setup and launch (Windows). Normally started by test.bat.
#   test.bat                 use homes\demo-rental if present, else homes\sample
#   test.bat homes\mine      use this home folder
#   test.bat /noclaude       skip installing Claude Code
#   test.bat /tests          run the test suite after installing
$ErrorActionPreference = 'Continue'
$noClaude = $false; $tests = $false; $homeArg = $null
foreach ($a in $args) {
  if ($a -ieq '/noclaude') { $noClaude = $true } elseif ($a -ieq '/tests') { $tests = $true } else { $homeArg = $a }
}
$port = 5173
$here = if ($PSScriptRoot) { $PSScriptRoot } else { (Get-Location).Path }

function Step($t) { Write-Host ''; Write-Host "=== $t ===" -ForegroundColor Cyan }
function Fail($m) { Write-Host ''; Write-Host "[X] $m" -ForegroundColor Red; Write-Host 'Setup stopped. Fix the problem above and run test.bat again.'; exit 1 }
function RefreshPath {
  $m = [Environment]::GetEnvironmentVariable('Path', 'Machine'); $u = [Environment]::GetEnvironmentVariable('Path', 'User')
  $env:Path = "$m;$u;$env:ProgramFiles\nodejs;$env:APPDATA\npm"
}

# 0. the project itself
$proj = $here
if (-not (Test-Path (Join-Path $here 'package.json'))) {
  $proj = Join-Path $here 'OpenPlan'
  if (-not (Test-Path (Join-Path $proj 'package.json'))) {
    Step '0/5  Downloading OpenPlan'
    try {
      $zip = Join-Path $env:TEMP 'openplan.zip'; $tmp = Join-Path $env:TEMP 'openplan-x'
      Invoke-WebRequest -UseBasicParsing 'https://github.com/Click2x/OpenPlan/archive/refs/heads/main.zip' -OutFile $zip
      if (Test-Path $tmp) { Remove-Item -Recurse -Force $tmp }
      Expand-Archive -Force $zip $tmp
      Move-Item (Join-Path $tmp 'OpenPlan-main') $proj
    } catch { Fail "Could not download OpenPlan from github.com/Click2x/OpenPlan. $($_.Exception.Message)" }
  }
}
Set-Location $proj
Write-Host "Project folder: $proj"

# 1. Node
Step '1/5  Node.js'
RefreshPath
$major = 0
if (Get-Command node -ErrorAction SilentlyContinue) { $major = [int](((& node -v) -replace '^v', '').Split('.')[0]) }
if ($major -lt 20) {
  Write-Host 'Node.js 20 or newer is needed. Installing with winget...'
  if (-not (Get-Command winget -ErrorAction SilentlyContinue)) { Fail 'winget is not available. Install the LTS version of Node.js from https://nodejs.org then run test.bat again.' }
  winget install OpenJS.NodeJS.LTS --silent --accept-package-agreements --accept-source-agreements
  RefreshPath
  if (-not (Get-Command node -ErrorAction SilentlyContinue)) { Fail 'Node.js did not install. Install the LTS version from https://nodejs.org then run test.bat again.' }
}
Write-Host "Node $(& node -v) ready."

# 2. packages
Step '2/5  Project packages'
& npm.cmd install --no-fund --no-audit
if ($LASTEXITCODE -ne 0) { Fail 'npm install failed. Check your internet connection.' }

$homeDir = if ($homeArg) { $homeArg } elseif (Test-Path 'homes\demo-rental\home.json') { 'homes\demo-rental' } else { 'homes\sample' }
if (-not (Test-Path (Join-Path $homeDir 'home.json')) -and $homeDir -ieq 'homes\sample') { & npm.cmd run sample }
if (-not (Test-Path (Join-Path $homeDir 'home.json'))) { Write-Host "[!] $homeDir\home.json not found. The app will start empty." -ForegroundColor Yellow }

# 3. Claude Code
Step '3/5  Claude Code'
if ($noClaude) { Write-Host 'Skipped.' }
elseif (Get-Command claude -ErrorAction SilentlyContinue) { Write-Host 'Already installed.' }
else {
  & npm.cmd install -g '@anthropic-ai/claude-code'
  RefreshPath
  if (Get-Command claude -ErrorAction SilentlyContinue) { Write-Host 'Claude Code installed.' }
  else { Write-Host '[!] Claude Code did not install. You can still use the app: click "Add with AI" inside it.' -ForegroundColor Yellow }
}

# 4. let Claude Code drive the app
Step '4/5  Connect Claude Code to OpenPlan'
$cfg = [ordered]@{ mcpServers = [ordered]@{ openplan = [ordered]@{ command = 'npx'; args = @('tsx', 'src/mcp/server.ts'); env = [ordered]@{ HS_HOME = ($homeDir -replace '\\', '/') } } } }
[IO.File]::WriteAllText((Join-Path $proj '.mcp.json'), ($cfg | ConvertTo-Json -Depth 6), (New-Object Text.UTF8Encoding($false)))
Write-Host "Wrote .mcp.json for home folder $homeDir"
if ($tests) { Step 'Tests'; & npm.cmd test }

# 5. run
Step '5/5  Starting OpenPlan'
$homeAbs = (Resolve-Path -LiteralPath $homeDir -ErrorAction SilentlyContinue)
$homeAbs = if ($homeAbs) { $homeAbs.Path } else { Join-Path $proj $homeDir }
$cmd = "`$env:HS_HOME='$homeAbs'; npm.cmd run dev -- --port $port --strictPort"
Start-Process powershell -WorkingDirectory $proj -ArgumentList '-NoExit', '-ExecutionPolicy', 'Bypass', '-Command', $cmd
Write-Host 'Waiting for the server...'
$up = $false
for ($i = 0; $i -lt 40 -and -not $up; $i++) {
  Start-Sleep -Seconds 1
  try { $null = Invoke-WebRequest -UseBasicParsing "http://127.0.0.1:$port/" -TimeoutSec 2; $up = $true } catch { }
}
if (-not $up) { Fail 'The server did not answer. Look at the OpenPlan server window for the error.' }
Start-Process "http://127.0.0.1:$port"

Write-Host ''
Write-Host '================================================================'
Write-Host " OpenPlan is running at http://127.0.0.1:$port"
Write-Host " Home folder: $homeDir"
Write-Host ''
Write-Host ' WITH Claude Code, which edits the app live:'
Write-Host '   1. Open a new terminal in this folder:'
Write-Host "      $proj"
Write-Host '   2. Run: claude   and sign in the first time.'
Write-Host '   3. Approve the openplan tools when asked.'
Write-Host '   4. Say: Follow playbook/INTAKE.md and build my home from my sketches.'
Write-Host ''
Write-Host ' WITHOUT a local agent, using any chat assistant on any device:'
Write-Host '   Click "Add with AI" in the app, copy the instructions into your'
Write-Host '   assistant with your photos, then paste its reply back and Apply.'
Write-Host '================================================================'
