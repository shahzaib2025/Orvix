@echo off
setlocal EnableDelayedExpansion
cd /d "%~dp0"
set "PATH=!PATH:C:\nude.js;=!"
set "PATH=!PATH:;C:\nude.js=!"
set "PATH=!PATH:C:\nude.js=!"
start "Orvix Desktop" cmd /c "npm run desktop"
exit /b 0
