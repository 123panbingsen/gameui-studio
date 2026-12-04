@echo off
chcp 65001 >nul
title GameUI Studio 开发模式
cd /d "%~dp0"

echo.
echo   开发模式：改代码即时生效（热更新）
echo   端口固定 8642，不自动切换
echo.

where node >nul 2>nul
if errorlevel 1 (
  echo   [错误] 没找到 Node.js，请先安装：https://nodejs.org
  pause
  exit /b 1
)

if not exist "node_modules" (
  echo   [准备] 首次运行，正在安装依赖 ...
  call npm install
  if errorlevel 1 (
    echo   [错误] 依赖安装失败。
    pause
    exit /b 1
  )
)

start "" http://localhost:8642/
call npm run dev

echo.
pause
