@echo off
chcp 65001 >nul
title 停止 GameUI Studio
cd /d "%~dp0"

if not exist ".runtime\server.pid" (
  echo.
  echo   没有找到运行中的实例。
  echo.
  timeout /t 2 >nul
  exit /b 0
)

set /p PID=<".runtime\server.pid"
echo.
echo   正在停止（PID %PID%）...
taskkill /PID %PID% /T /F >nul 2>nul
del /q ".runtime\server.pid" 2>nul
del /q ".runtime\server.port" 2>nul
echo   已停止。
echo.
timeout /t 2 >nul
