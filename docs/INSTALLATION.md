# 🛠️ Installation Guide

This guide covers the detailed setup required to run YTSave Pro on your local machine.

## 1. Python Setup
- Download and install **Python 3.10 or higher** from [python.org](https://www.python.org/).
- **Important:** During installation, check the box that says **"Add Python to PATH"**.

## 2. Node.js Setup
- Download and install the **LTS version** of Node.js from [nodejs.org](https://nodejs.org/).
- This will also install `npm` (Node Package Manager), which is required for the frontend.

## 3. FFmpeg Setup (High Quality Support)
FFmpeg is a free tool used to merge high-quality video and audio. Without it, you are limited to 720p.

### Windows Installation:
1. Download the "essentials" build from [gyan.dev](https://www.gyan.dev/ffmpeg/builds/).
2. Extract the ZIP file to a folder (e.g., `C:\ffmpeg`).
3. Add the `bin` folder (e.g., `C:\ffmpeg\bin`) to your **System Environment Variables (PATH)**.
4. Verify by typing `ffmpeg -version` in your terminal.

## 4. Running the Project
Once the above are installed:
1. Navigate to the project root folder.
2. Double-click **`start.bat`**.
3. Everything else is handled automatically!
