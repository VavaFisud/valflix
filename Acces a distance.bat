@echo off
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js manque. Installe-le depuis https://nodejs.org puis relance. & pause & exit /b)
if not exist node_modules call npm install --no-audit --no-fund
node tunnel.js
pause
