@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"
title QUANG ZALO AI - Cai dat
echo ============================================
echo   QUANG ZALO AI V1 - CAI DAT
echo ============================================

where node >nul 2>nul || (echo [LOI] Chua cai Node.js. Tai ban LTS tai https://nodejs.org & pause & exit /b 1)
where npm >nul 2>nul || (echo [LOI] Khong tim thay npm. & pause & exit /b 1)
for /f "delims=" %%v in ('node -p "process.versions.node"') do set NODEV=%%v
node -e "const [a,b]=process.versions.node.split('.').map(Number);process.exit(a>20||(a===20&&b>=11)?0:1)" || (echo [LOI] Can Node.js ^>= 20.11, hien tai %NODEV% & pause & exit /b 1)
echo [OK] Node.js %NODEV%

if not exist ".env" (echo [..] Tao file .env tu .env.example)
call node scripts\setup-env.mjs || goto :fail

echo [..] Cai dat dependencies (chi trong thu muc du an nay)...
call npm install --no-audit --no-fund || goto :fail

echo [..] Kiem tra MongoDB...
call node scripts\check-mongo.mjs
if errorlevel 1 (
  echo [CANH BAO] Khong ket noi duoc MongoDB. Cai MongoDB Community Server roi chay lai, hoac sua MONGODB_URI trong .env
)

echo [..] Build shared + backend + dashboard...
call npm run build || goto :fail

echo [..] Kiem tra TypeScript...
call npm run typecheck || goto :fail

echo.
echo ============================================
echo   CAI DAT HOAN TAT. Chay start.cmd de khoi dong.
echo   LUU Y: Sao luu file .env (chua khoa ma hoa).
echo ============================================
pause
exit /b 0

:fail
echo.
echo [LOI] Cai dat that bai. Xem thong bao loi phia tren.
pause
exit /b 1
