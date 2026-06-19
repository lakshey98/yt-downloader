
@echo off
setlocal
echo ==========================================
echo       YTSave Pro - Clean Launcher
echo ==========================================

:: 1. Kill any existing processes on our ports to prevent "zombie" errors
echo [*] Cleaning up old processes...
for /f "tokens=5" %%a in ('netstat -aon ^| findstr :8829') do taskkill /f /pid %%a >nul 2>&1
for /f "tokens=5" %%a in ('netstat -aon ^| findstr :8830') do taskkill /f /pid %%a >nul 2>&1

:: 2. Check Dependencies
echo [*] Checking environment...
python --version >nul 2>&1 || (echo [ERROR] Python not found. && pause && exit)
node --version >nul 2>&1 || (echo [ERROR] Node.js not found. && pause && exit)

:: 3. Setup Backend
echo [*] Starting Backend (8829)...
cd backend
if not exist "venv" (
    echo [*] Creating virtual environment...
    python -m venv venv
)
:: Automatically update the engine every time it starts
start "YTSave_Backend" cmd /c "venv\Scripts\activate && echo Updating Engine... && pip install -r requirements.txt --quiet && pip install --upgrade yt-dlp --quiet && python main.py"
cd ..

:: 4. Setup Frontend
echo [*] Starting Frontend (8830)...
cd frontend
if not exist "node_modules" (
    echo [*] Installing frontend dependencies...
    npm install --silent
)
start "YTSave_Frontend" cmd /c "npm run dev"
cd ..

:: 5. Launch Browser
echo [*] Launching in 5 seconds...
timeout /t 5 /nobreak >nul
start http://127.0.0.1:8830

echo ==========================================
echo    CLEAN START COMPLETE
echo    System is fully updated and ready.
echo ==========================================
pause





