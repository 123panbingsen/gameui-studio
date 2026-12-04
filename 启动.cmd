@echo off
setlocal
cd /d "%~dp0"
title GameUI Studio

echo.
echo   GameUI Studio is starting...
echo.

set "NODE_EXE="
for %%N in (node.exe) do set "NODE_EXE=%%~$PATH:N"
if not defined NODE_EXE if exist "%ProgramFiles%\nodejs\node.exe" set "NODE_EXE=%ProgramFiles%\nodejs\node.exe"
if not defined NODE_EXE if exist "%LOCALAPPDATA%\Programs\nodejs\node.exe" set "NODE_EXE=%LOCALAPPDATA%\Programs\nodejs\node.exe"
if not defined NODE_EXE (
  echo   ERROR: Node.js 18+ was not found.
  echo   Install from https://nodejs.org and run Start.cmd again.
  echo.
  pause
  exit /b 1
)

if not exist "node_modules\vite" (
  echo   Installing project dependencies for first launch...
  call npm install
  if errorlevel 1 (
    echo   ERROR: npm install failed. Check network and retry.
    pause
    exit /b 1
  )
)

"%NODE_EXE%" server.mjs
set "RC=%ERRORLEVEL%"
if not "%RC%"=="0" (
  echo.
  echo   GameUI Studio stopped with exit code %RC%.
  pause
)
endlocal
