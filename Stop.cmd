@echo off
setlocal
cd /d "%~dp0"
set "PID_FILE=.runtime\server.pid"
if not exist "%PID_FILE%" (
  echo No GameUI Studio server is running.
  timeout /t 2 >nul
  exit /b 0
)
set /p SERVER_PID=<"%PID_FILE%"
echo Stopping GameUI Studio (PID %SERVER_PID%)...
taskkill /PID %SERVER_PID% /T /F >nul 2>nul
del /q ".runtime\server.pid" 2>nul
del /q ".runtime\server.port" 2>nul
echo Stopped.
timeout /t 2 >nul
endlocal
