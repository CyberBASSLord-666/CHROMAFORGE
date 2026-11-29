@echo off
setlocal
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Install Node.js 22.12 or later from https://nodejs.org, then reopen this launcher.
  pause
  exit /b 1
)
node scripts\play.mjs --open
if errorlevel 1 pause
