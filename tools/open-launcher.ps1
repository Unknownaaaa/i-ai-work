# Open the _iwork launcher in Chrome app mode.
# Backend is started if not already up. Chrome is located by common install
# paths or the App Paths registry key; if none is found the default browser is
# used instead. Everything in this file stays ASCII on purpose (PS 5.1 reads
# non-ASCII by the local codepage and mangles paths).
#
# Usage:  powershell -NoProfile -ExecutionPolicy Bypass -File open-launcher.ps1 [-DryRun]

param([switch]$DryRun)

$ErrorActionPreference = 'SilentlyContinue'

$root = $env:IWORK_ROOT
if (-not $root) { $root = Split-Path -Parent $PSScriptRoot }
if (-not $root.EndsWith('\')) { $root = $root + '\' }

$url       = 'http://127.0.0.1:8800/'
$health    = 'http://127.0.0.1:8800/api/health'
$backend   = Join-Path $root 'backend'
$python    = Join-Path $backend '.venv\Scripts\python.exe'
$profile   = Join-Path $root '.chromeapp'

# ---------- 1. backend ----------
$up = $false
try {
    Invoke-WebRequest -Uri $health -UseBasicParsing -TimeoutSec 2 | Out-Null
    $up = $true
} catch { $up = $false }

if (-not $up) {
    if (Test-Path $python) {
        if (-not $DryRun) {
            Start-Process -FilePath $python `
                -ArgumentList '-m','uvicorn','app:app','--host','127.0.0.1','--port','8800' `
                -WorkingDirectory $backend -WindowStyle Hidden
            Start-Sleep -Seconds 3
        }
    } else {
        Write-Host "backend venv not found: $python"
        if (-not $DryRun) { Read-Host 'press enter to exit' | Out-Null }
        exit 1
    }
}

# ---------- 2. chrome ----------
$candidates = @()
if ($env:ProgramFiles) { $candidates += (Join-Path $env:ProgramFiles 'Google\Chrome\Application\chrome.exe') }
if (${env:ProgramFiles(x86)}) { $candidates += (Join-Path ${env:ProgramFiles(x86)} 'Google\Chrome\Application\chrome.exe') }
if ($env:LocalAppData) { $candidates += (Join-Path $env:LocalAppData 'Google\Chrome\Application\chrome.exe') }

$chrome = $candidates | Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1

if (-not $chrome) {
    $reg = Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\chrome.exe'
    if ($reg) { $chrome = $reg.'(default)' }
}
if (-not $chrome -or -not (Test-Path $chrome)) {
    $cmd = Get-Command chrome.exe -ErrorAction SilentlyContinue
    if ($cmd) { $chrome = $cmd.Source }
}

# ---------- 3. open ----------
if ($DryRun) {
    Write-Host "root     : $root"
    Write-Host "backend  : $(if ($up) { 'online' } else { 'offline (will start)' })"
    Write-Host "chrome   : $(if ($chrome) { $chrome } else { 'not found -> default browser' })"
    exit 0
}

if ($chrome) {
    Start-Process -FilePath $chrome -ArgumentList @("--app=$url", "--user-data-dir=$profile")
} else {
    Start-Process $url
}