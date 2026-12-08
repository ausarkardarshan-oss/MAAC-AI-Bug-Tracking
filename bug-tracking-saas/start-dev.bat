@echo off
echo =============================================
echo   MAAC AI Bug Tracking SaaS - Dev Startup
echo =============================================
echo.

REM Start Backend
start "MAAC Backend (port 5001)" cmd /k "cd /d %~dp0server && node server.js"

REM Wait 3 seconds for backend to start
timeout /t 3 /nobreak >nul

REM Start Frontend
start "MAAC Frontend (port 5175)" cmd /k "cd /d %~dp0client && npm run dev"

echo.
echo Both servers starting...
echo Backend:  http://localhost:5001
echo Frontend: http://localhost:5175
echo.
echo Close the two opened terminal windows to stop the servers.
pause

