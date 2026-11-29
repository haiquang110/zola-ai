@echo off
chcp 65001 >nul
cd /d "%~dp0"
call stop.cmd
timeout /t 2 /nobreak >nul
call start.cmd %*
