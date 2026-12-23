@echo off
chcp 65001 >nul
cd /d "%~dp0oni-a650-tester"
call build.bat
exit /b %ERRORLEVEL%
