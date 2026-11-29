@echo off
chcp 65001 >nul
rem Tao loi tat trong thu muc Startup cua nguoi dung hien tai (khong can quyen admin)
set "ROOT=%~dp0.."
set "STARTUP=%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup"
> "%STARTUP%\QuangZaloAI.vbs" echo Set sh = CreateObject("WScript.Shell")
>> "%STARTUP%\QuangZaloAI.vbs" echo sh.Run "cmd /c cd /d ""%ROOT%"" && start.cmd --no-browser > logs\autostart.log 2>&1", 0, False
echo [OK] Da bat khoi dong cung Windows: %STARTUP%\QuangZaloAI.vbs
pause
