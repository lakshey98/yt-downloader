@echo off
setlocal
echo ==========================================
echo    YTSave Pro - Standalone Build Script
echo ==========================================

:: 1. Build the frontend assets
echo [*] Building frontend production assets...
cd frontend
if not exist "node_modules" (
    echo [*] Installing frontend dependencies...
    call npm install --silent
)
call npm run build
cd ..

:: 2. Activate backend environment and install pyinstaller
echo [*] Preparing backend environment...
cd backend
if not exist "venv" (
    echo [*] Creating virtual environment...
    python -m venv venv
)
call venv\Scripts\activate
echo [*] Installing PyInstaller & Dependencies...
pip install -r requirements.txt --quiet
pip install pyinstaller --quiet
cd ..

:: 3. Run PyInstaller
echo [*] Building standalone executable...
pyinstaller --clean YTSavePro.spec

echo ==========================================
echo    BUILD COMPLETE!
echo    Your standalone portable app is located at:
echo    dist\YTSavePro.exe
echo ==========================================
pause
