@echo off
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js non e installato o non e nel PATH.
  echo Scaricalo da https://nodejs.org ^(versione LTS^), installalo, poi riapri questo file.
  pause
  exit /b
)
if not exist node_modules (
  echo Installo le dipendenze...
  call npm install
)
echo Avvio su http://localhost:3000
start "" http://localhost:3000
node server.js
pause
