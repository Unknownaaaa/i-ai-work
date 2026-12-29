@echo off
chcp 65001 >nul
setlocal
rem ROOT is this folder (_iwork). Everything the launcher does stays inside it.
set "ROOT=%~dp0"
set "IWORK_ROOT=%ROOT%"
rem open-launcher.ps1 starts the backend when it is down, then opens Chrome in
rem app mode (falls back to the default browser when Chrome is not installed).
powershell -NoProfile -ExecutionPolicy Bypass -File "%ROOT%tools\open-launcher.ps1"
endlocal