@echo off
cd /d "%~dp0"
if not exist node_modules call npm install
call npm run bouw
echo.
echo Het programma staat in: %~dp0dist\IsoldeServer.exe
pause
