@echo off
title MAAC AI Bug Tracking - Launch Dev Environment
echo ====================================================
echo   MAAC AI Bug Tracking SaaS - Complete Dev Starter
echo ====================================================
echo.

REM Start Backend Server
echo [1/2] Starting Backend API on http://localhost:5000 ...
start "MAAC Backend (Port 5000)" cmd /k "cd /d "%~dp0bug-tracking-saas\server" && node server.js"

REM Wait 3 seconds for MongoDB and Express to initialize
timeout /t 3 /nobreak >nul

REM Start Frontend Vite Server
echo [2/2] Starting Frontend Client on http://localhost:5173 ...
start "MAAC Frontend (Port 5173)" cmd /k "cd /d "%~dp0bug-tracking-saas\client" && npm run dev"

echo.
echo ====================================================
echo   Servers are now launching in separate windows!
echo   Backend:  http://localhost:5000 (API: /api/v1)
echo   Frontend: http://localhost:5173
echo ====================================================
echo.
pause

