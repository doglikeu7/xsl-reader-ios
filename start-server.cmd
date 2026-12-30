@echo off
setlocal
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo 未找到 Node.js，请先安装 Node.js 18 或更新版本并重新打开此窗口。
  pause
  exit /b 1
)
node "server\server.mjs"
if errorlevel 1 pause
