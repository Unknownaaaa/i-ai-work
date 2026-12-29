@echo off
chcp 65001 >nul
cd /d "%~dp0"
rem stdout of this process and of any ComfyUI child must stay utf-8:
rem some custom-node packages print symbols like the check mark and crash under GBK
set PYTHONIOENCODING=utf-8
set PYTHONUTF8=1
echo _iwork backend  ->  http://127.0.0.1:8800
echo log: backend\logs\backend.out.log
if not exist logs mkdir logs
rem stdout+stderr both go to the log: a process that dies in a minimized
rem window otherwise leaves no traceback at all
".venv\Scripts\python.exe" -m uvicorn app:app --host 127.0.0.1 --port 8800 > logs\backend.out.log 2>&1
echo. >> logs\backend.out.log
echo [run.cmd] backend exited with code %ERRORLEVEL% >> logs\backend.out.log
echo backend exited, code %ERRORLEVEL%, see logs\backend.out.log
rem 不要 pause：这个脚本由计划任务拉起，停在这里会让任务一直卡在 Running
exit /b %ERRORLEVEL%