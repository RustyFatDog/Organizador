@echo off
setlocal
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo No se encuentra Node.js. Instalalo con:
  echo    winget install OpenJS.NodeJS.LTS
  echo y vuelve a abrir esta ventana.
  pause
  exit /b 1
)

if not exist node_modules (
  echo Instalando dependencias...
  call npm install || (pause & exit /b 1)
)

set TZ=Europe/Madrid
call npm start
pause
