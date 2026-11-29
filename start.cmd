@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"
title QUANG ZALO AI
if not exist ".env" (echo [LOI] Chua co .env - chay install.cmd truoc & pause & exit /b 1)
if not exist "apps\server\dist\main.js" (echo [LOI] Chua build - chay install.cmd truoc & pause & exit /b 1)
if exist "storage\runtime.json" (
  node -e "const r=require('./storage/runtime.json');try{process.kill(r.pid,0);console.log('[!] Server dang chay (PID '+r.pid+') tai http://localhost:'+r.port);process.exit(1)}catch{process.exit(0)}" || (pause & exit /b 0)
)
call node scripts\check-mongo.mjs || (echo [LOI] MongoDB chua san sang. & pause & exit /b 1)
for /f "tokens=2 delims==" %%p in ('findstr /b "PORT=" .env') do set PORT=%%p
if "%PORT%"=="" set PORT=3000
echo ============================================
echo   QUANG ZALO AI V1
echo   Dashboard: http://localhost:%PORT%
echo   Dung server: stop.cmd  (hoac Ctrl+C trong cua so nay)
echo ============================================
set NODE_ENV=production
if /i "%1"=="--no-browser" (node apps\server\dist\main.js) else (node apps\server\dist\main.js --open)
