import os
import asyncio
import json
import yt_dlp
import re
import shutil
import logging
import time
import sys
import socket
import ipaddress
from urllib.parse import urlparse
from fastapi import FastAPI, WebSocket, WebSocketDisconnect, HTTPException, Request
from fastapi.responses import JSONResponse
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from pathlib import Path
from collections import defaultdict

# Initialize Logging
logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("YTSavePro")

app = FastAPI(title="YTSave Pro API")

# Load environment configurations
PUBLIC_MODE = os.environ.get("PUBLIC_MODE", "false").lower() == "true"
ADMIN_KEY = os.environ.get("ADMIN_KEY", "ytsavepro-secret-key")

# Simple In-Memory Rate Limiter
class RateLimiter:
    def __init__(self, requests_per_minute: int = 15, max_active_ws: int = 3):
        self.requests_per_minute = requests_per_minute
        self.max_active_ws = max_active_ws
        self.request_history = defaultdict(list)
        self.active_ws_count = defaultdict(int)

    def is_rate_limited(self, ip: str) -> bool:
        now = time.time()
        self.request_history[ip] = [t for t in self.request_history[ip] if now - t < 60]
        if len(self.request_history[ip]) >= self.requests_per_minute:
            return True
        self.request_history[ip].append(now)
        return False

    def acquire_ws(self, ip: str) -> bool:
        if self.active_ws_count[ip] >= self.max_active_ws:
            return False
        self.active_ws_count[ip] += 1
        return True

    def release_ws(self, ip: str):
        if self.active_ws_count[ip] > 0:
            self.active_ws_count[ip] -= 1

limiter = RateLimiter(requests_per_minute=20, max_active_ws=3)

# SSRF Protection Check
async def validate_url_for_ssrf(url: str):
    try:
        parsed = urlparse(url)
        if not parsed.hostname:
            raise HTTPException(status_code=400, detail="Invalid URL format.")
        
        loop = asyncio.get_running_loop()
        ip_str = await loop.run_in_executor(None, socket.gethostbyname, parsed.hostname)
        ip = ipaddress.ip_address(ip_str)
        
        if (ip.is_loopback or 
            ip.is_private or 
            ip.is_link_local or 
            ip.is_multicast or 
            ip.is_reserved or 
            ip.is_unspecified):
            raise HTTPException(status_code=400, detail="Access denied: URL points to an internal network address.")
    except socket.gaierror:
        raise HTTPException(status_code=400, detail="Invalid hostname: Could not resolve target host.")
    except Exception as e:
        if isinstance(e, HTTPException):
            raise e
        raise HTTPException(status_code=400, detail=f"Invalid URL: {str(e)}")

# Admin Access Helper
async def check_admin_access(request: Request):
    if PUBLIC_MODE:
        admin_key = request.headers.get("X-Admin-Key")
        if admin_key != ADMIN_KEY:
            raise HTTPException(status_code=403, detail="Access denied: Admin panel disabled in public mode.")

# Background Storage Cleanup
async def start_cleanup_scheduler():
    """Background task to delete files older than 5 minutes from the downloads directory."""
    while True:
        try:
            await asyncio.sleep(60) # Run cleanup check every minute
            logger.info("Running storage cleanup task...")
            now = time.time()
            max_age_seconds = 300 # 5 minutes
            
            if DOWNLOAD_DIR.exists():
                for root, dirs, files in os.walk(DOWNLOAD_DIR):
                    for file in files:
                        file_path = Path(root) / file
                        try:
                            file_stat = file_path.stat()
                            mtime = file_stat.st_mtime
                            if now - mtime > max_age_seconds:
                                os.remove(file_path)
                                logger.info(f"Cleanup: Deleted expired file {file_path}")
                        except Exception as ex:
                            logger.error(f"Error checking/deleting file {file_path}: {ex}")
                    
                    for directory in dirs:
                        dir_path = Path(root) / directory
                        try:
                            if not os.listdir(dir_path):
                                os.rmdir(dir_path)
                                logger.info(f"Cleanup: Removed empty directory {dir_path}")
                        except Exception as ex:
                            logger.error(f"Error removing empty directory {dir_path}: {ex}")
                            
        except asyncio.CancelledError:
            break
        except Exception as e:
            logger.error(f"Error in cleanup scheduler: {e}")

# Configure CORS
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

@app.middleware("http")
async def rate_limit_middleware(request: Request, call_next):
    if request.url.path.startswith("/api/"):
        client_ip = request.client.host if request.client else "127.0.0.1"
        if limiter.is_rate_limited(client_ip):
            return JSONResponse(
                status_code=429,
                content={"detail": "Too many requests. Please try again in a minute."}
            )
    response = await call_next(request)
    return response

# Workspace Setup
if getattr(sys, 'frozen', False):
    # PyInstaller bundle path
    BASE_DIR = Path(sys._MEIPASS)
    # Executable path for persistent storage
    EXE_DIR = Path(sys.executable).parent
    DOWNLOAD_DIR = EXE_DIR / "downloads"
else:
    BASE_DIR = Path(__file__).parent.parent.resolve()
    DOWNLOAD_DIR = BASE_DIR / "downloads"

DOWNLOAD_DIR.mkdir(exist_ok=True)
FRONTEND_DIR = BASE_DIR / "frontend" / "dist"

# Check if portable FFmpeg is installed in local bin folder
LOCAL_BIN_DIR = BASE_DIR / "backend" / "bin" if not getattr(sys, 'frozen', False) else EXE_DIR / "bin"
if LOCAL_BIN_DIR.exists():
    os.environ["PATH"] = str(LOCAL_BIN_DIR) + os.pathsep + os.environ["PATH"]

# Serve downloads as static files
app.mount("/files", StaticFiles(directory=str(DOWNLOAD_DIR)), name="files")



def format_info_response(info):
    """Clean and structure the yt-dlp info object for the frontend."""
    is_playlist = info.get("_type") == "playlist" or "entries" in info
    
    entries = []
    if is_playlist:
        for entry in info.get("entries", []):
            if entry:
                entries.append({
                    "id": entry.get("id"),
                    "title": entry.get("title") or "Unknown Title",
                    "url": entry.get("url") or f"https://www.youtube.com/watch?v={entry.get('id')}",
                    "duration": entry.get("duration") or 0,
                    "thumbnail": entry.get("thumbnail") or "",
                })

    formats = []
    if "formats" in info:
        for f in info.get("formats", []):
            if f.get("vcodec") != "none" or f.get("acodec") != "none":
                formats.append({
                    "format_id": f.get("format_id"),
                    "ext": f.get("ext"),
                    "resolution": f.get("resolution") or f.get("format_note") or "Unknown",
                    "filesize": f.get("filesize") or f.get("filesize_approx") or 0,
                })

    return {
        "title": info.get("title", "Unknown Title"),
        "thumbnail": info.get("thumbnail") or (info.get("thumbnails", [{}])[0].get("url") if info.get("thumbnails") else ""),
        "duration": info.get("duration", 0),
        "is_playlist": is_playlist,
        "entries": entries,
        "formats": formats
    }

@app.get("/api/info")
async def get_video_info(url: str):
    logger.info(f"API Request: Get Info for {url}")
    if not url:
        raise HTTPException(status_code=400, detail="URL is required")
    
    # SSRF Protection Check
    await validate_url_for_ssrf(url)
    
    # ADVANCED BYPASS: We spoof mobile clients to bypass "Reload" and "Bot" challenges
    ydl_opts = {
        'quiet': True,
        'no_warnings': True,
        'extract_flat': True,
        'extractor_args': {
            'youtube': {
                'player_client': ['android', 'ios'],
                'player_skip': ['webpage', 'configs', 'js'],
            }
        },
        'user_agent': 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121.0.0.0 Mobile Safari/537.36',
    }

    try:
        with yt_dlp.YoutubeDL(ydl_opts) as ydl:
            info = ydl.extract_info(url, download=False)
            if not info:
                raise Exception("YouTube returned no data.")
            return format_info_response(info)
    except Exception as e:
        error_str = str(e)
        logger.error(f"Extraction error: {error_str}")
        if "confirm you’re not a bot" in error_str:
            raise HTTPException(status_code=500, detail="YouTube IP Block. Try mobile hotspot or wait 15 mins.")
        raise HTTPException(status_code=500, detail=error_str)

@app.websocket("/ws/download")
async def websocket_download(websocket: WebSocket):
    client_ip = websocket.client.host if websocket.client else "127.0.0.1"
    if not limiter.acquire_ws(client_ip):
        await websocket.accept()
        await websocket.send_json({
            "status": "error",
            "message": "Too many active download connections from your IP. Limit is 3."
        })
        await websocket.close()
        return

    await websocket.accept()
    try:
        loop = asyncio.get_event_loop()
        semaphore = asyncio.Semaphore(3) # Max 3 simultaneous downloads

        async def download_task(url, video_id, params):
            logger.info(f"Task Queued: {video_id} - {url}")
            
            async with semaphore:
                logger.info(f"Task Started: {video_id}")
                
                # 1. Load User Preferences
                format_type = params.get("format_type", "mp4")
                quality = params.get("quality", "best")
                is_playlist = params.get("is_playlist", False)
                playlist_title = params.get("playlist_title", "Playlist")
                use_gpu = params.get("use_gpu", True)
                use_subtitles = params.get("use_subtitles", True)
                split_chapters = params.get("split_chapters", False)
                
                # Detect portable static FFmpeg location
                ffmpeg_exe = "ffmpeg.exe" if os.name == 'nt' else "ffmpeg"
                portable_ffmpeg_path = LOCAL_BIN_DIR / ffmpeg_exe
                ffmpeg_available = shutil.which("ffmpeg") is not None or portable_ffmpeg_path.exists()
                last_update_time = 0
                final_filepath = None
                
                def progress_hook(d):
                    nonlocal last_update_time, final_filepath
                    try:
                        if d['status'] == 'downloading':
                            current_time = time.time()
                            if current_time - last_update_time < 0.3:
                                return
                            last_update_time = current_time

                            p_str = d.get('_percent_str', '0%')
                            p = re.sub(r'\x1b\[[0-9;]*m', '', p_str).replace('%', '').strip()
                            
                            loop.call_soon_threadsafe(
                                lambda: asyncio.create_task(websocket.send_json({
                                    "video_id": video_id,
                                    "status": "downloading",
                                    "progress": float(p) if p else 0,
                                    "speed": d.get('_speed_str', 'N/A'),
                                    "eta": d.get('_eta_str', 'N/A'),
                                }))
                            )
                        elif d['status'] == 'finished':
                            final_filepath = d.get('filename')
                            status_str = "converting" if format_type in ['mp3', 'wav'] else "merging"
                            loop.call_soon_threadsafe(
                                lambda: asyncio.create_task(websocket.send_json({
                                    "video_id": video_id,
                                    "status": status_str,
                                    "progress": 100
                                }))
                            )
                    except Exception as e:
                        logger.error(f"Hook Error for {video_id}: {e}")

                def postprocessor_hook(d):
                    nonlocal final_filepath
                    if d['status'] == 'finished':
                        final_filepath = d.get('info_dict', {}).get('_filename') or final_filepath

                # 2. Setup Paths
                if is_playlist:
                    clean_title = re.sub(r'[\\/*?:"<>|]', "", playlist_title)
                    template = str(DOWNLOAD_DIR / "Playlists" / clean_title / "%(title)s.%(ext)s")
                else:
                    sub = "Audio" if format_type in ['mp3', 'wav'] else "Videos"
                    template = str(DOWNLOAD_DIR / sub / "%(title)s.%(ext)s")

                # 3. Configure Format Logic
                quality_map = {
                    "best": "bestvideo+bestaudio/best",
                    "2160p": "bestvideo[height<=2160]+bestaudio/best[height<=2160]",
                    "1440p": "bestvideo[height<=1440]+bestaudio/best[height<=1440]",
                    "1080p": "bestvideo[height<=1080]+bestaudio/best[height<=1080]",
                    "720p": "bestvideo[height<=720]+bestaudio/best[height<=720]",
                }
                
                if format_type in ['mp3', 'wav']:
                    fmt = 'bestaudio/best'
                else:
                    fmt = quality_map.get(quality, "bestvideo+bestaudio/best")
                    if not ffmpeg_available: fmt = "best"

                ydl_opts = {
                    'format': fmt,
                    'outtmpl': template,
                    'progress_hooks': [progress_hook],
                    'postprocessor_hooks': [postprocessor_hook],
                    'quiet': True,
                    'no_warnings': True,
                    'noprogress': True,
                    'restrictfilenames': True,
                    'windowsfilenames': True,
                    'writesubtitles': use_subtitles,
                    'writeautomaticsub': use_subtitles,
                    'subtitleslangs': ['en.*'] if use_subtitles else [],
                    'split_chapters': split_chapters,
                    'postprocessors': [],
                    'merge_output_format': 'mp4' if format_type == 'mp4' else None,
                }

                if portable_ffmpeg_path.exists():
                    ydl_opts['ffmpeg_location'] = str(LOCAL_BIN_DIR)

                if use_gpu and ffmpeg_available:
                    ydl_opts['postprocessor_args'] = {'ffmpeg': ['-hwaccel', 'auto']}
                
                if format_type == 'mp3':
                    audio_quality = params.get("audio_quality", "320")
                    ydl_opts['postprocessors'].append({'key': 'FFmpegExtractAudio', 'preferredcodec': 'mp3', 'preferredquality': audio_quality})
                elif format_type == 'wav':
                    ydl_opts['postprocessors'].append({'key': 'FFmpegExtractAudio', 'preferredcodec': 'wav'})
                
                if ffmpeg_available:
                    if use_subtitles: ydl_opts['postprocessors'].append({'key': 'FFmpegEmbedSubtitle'})
                    ydl_opts['postprocessors'].append({'key': 'EmbedThumbnail', 'already_have_thumbnail': False})
                    ydl_opts['postprocessors'].append({'key': 'FFmpegMetadata'})

                # 4. Execute Download in background thread
                try:
                    await loop.run_in_executor(None, lambda: yt_dlp.YoutubeDL(ydl_opts).download([url]))
                    
                    relative_url = None
                    if final_filepath:
                        try:
                            abs_final = Path(final_filepath).resolve()
                            abs_download = DOWNLOAD_DIR.resolve()
                            rel_path = abs_final.relative_to(abs_download)
                            relative_url = f"/files/{rel_path.as_posix()}"
                        except Exception as ex:
                            logger.error(f"Error computing relative path: {ex}")

                    loop.call_soon_threadsafe(
                        lambda: asyncio.create_task(websocket.send_json({
                            "video_id": video_id, 
                            "status": "finished",
                            "download_url": relative_url
                        }))
                    )
                    logger.info(f"Task Complete: {video_id} - Served at: {relative_url}")
                except Exception as e:
                    logger.error(f"Task Failed: {e}")
                    loop.call_soon_threadsafe(
                        lambda: asyncio.create_task(websocket.send_json({"video_id": video_id, "status": "error", "message": str(e)}))
                    )

        while True:
            data = await websocket.receive_text()
            msg = json.loads(data)
            if msg.get("type") == "start_batch":
                for item in msg.get("items", []):
                    try:
                        await validate_url_for_ssrf(item['url'])
                        asyncio.create_task(download_task(item['url'], item['id'], msg.get("params", {})))
                    except Exception as e:
                        err_detail = getattr(e, "detail", str(e))
                        logger.error(f"WS SSRF blocked: {item['url']} - {err_detail}")
                        await websocket.send_json({
                            "video_id": item['id'],
                            "status": "error",
                            "message": f"Security Block: {err_detail}"
                        })
    except WebSocketDisconnect:
        logger.info("WS Disconnect")
    except Exception as e:
        logger.error(f"WS System Error: {e}")
    finally:
        limiter.release_ws(client_ip)


def get_ffmpeg_status():
    ffmpeg_exe = "ffmpeg.exe" if os.name == 'nt' else "ffmpeg"
    ffprobe_exe = "ffprobe.exe" if os.name == 'nt' else "ffprobe"
    ffmpeg_found = shutil.which("ffmpeg") is not None or (LOCAL_BIN_DIR / ffmpeg_exe).exists()
    ffprobe_found = shutil.which("ffprobe") is not None or (LOCAL_BIN_DIR / ffprobe_exe).exists()
    return "installed" if (ffmpeg_found and ffprobe_found) else "missing"

def run_self_update():
    import subprocess
    import sys
    try:
        logger.info("Auto-updating yt-dlp engine on startup...")
        subprocess.run([sys.executable, "-m", "pip", "install", "--upgrade", "yt-dlp"], capture_output=True, text=True, check=True)
        logger.info("Auto-update check completed.")
    except Exception as e:
        logger.error(f"Auto-update failed: {e}")

@app.on_event("startup")
async def startup_event():
    # Run in executor to avoid blocking main thread startup
    loop = asyncio.get_running_loop()
    loop.run_in_executor(None, run_self_update)
    # Start background file cleanup scheduler
    asyncio.create_task(start_cleanup_scheduler())

@app.get("/api/system-status")
async def system_status():
    return {
        "status": "online",
        "yt_dlp_version": yt_dlp.version.__version__,
        "ffmpeg": get_ffmpeg_status(),
        "storage_dir": str(DOWNLOAD_DIR),
        "public_mode": PUBLIC_MODE
    }

@app.post("/api/update-engine")
async def update_engine(request: Request):
    await check_admin_access(request)
    import subprocess
    import sys
    try:
        proc = await asyncio.create_subprocess_exec(
            sys.executable, "-m", "pip", "install", "--upgrade", "yt-dlp",
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE
        )
        stdout, stderr = await proc.communicate()
        if proc.returncode == 0:
            # reload yt-dlp to get new version
            import importlib
            importlib.reload(yt_dlp)
            return {"status": "success", "message": f"Successfully updated to {yt_dlp.version.__version__}"}
        else:
            raise Exception(stderr.decode().strip())
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Update failed: {str(e)}")

@app.post("/api/install-ffmpeg")
async def install_ffmpeg(request: Request):
    await check_admin_access(request)
    import urllib.request
    import zipfile
    import io
    
    if get_ffmpeg_status() == "installed":
        return {"status": "success", "message": "FFmpeg is already installed."}

    LOCAL_BIN_DIR.mkdir(exist_ok=True)
    
    ffmpeg_url = "https://github.com/ffbinaries/ffbinaries-prebuilt/releases/download/v4.4.1/ffmpeg-4.4.1-win-64.zip"
    ffprobe_url = "https://github.com/ffbinaries/ffbinaries-prebuilt/releases/download/v4.4.1/ffprobe-4.4.1-win-64.zip"
    
    try:
        def download_and_extract():
            # Download ffmpeg zip
            logger.info("Downloading FFmpeg zip from GitHub...")
            req = urllib.request.Request(
                ffmpeg_url, 
                headers={'User-Agent': 'Mozilla/5.0'}
            )
            response = urllib.request.urlopen(req)
            with zipfile.ZipFile(io.BytesIO(response.read())) as z:
                z.extractall(LOCAL_BIN_DIR)
                
            # Download ffprobe zip
            logger.info("Downloading FFprobe zip from GitHub...")
            req_probe = urllib.request.Request(
                ffprobe_url,
                headers={'User-Agent': 'Mozilla/5.0'}
            )
            response_probe = urllib.request.urlopen(req_probe)
            with zipfile.ZipFile(io.BytesIO(response_probe.read())) as z:
                z.extractall(LOCAL_BIN_DIR)
                
            logger.info("FFmpeg portable binaries installed successfully!")

        loop = asyncio.get_running_loop()
        await loop.run_in_executor(None, download_and_extract)
        
        # Add to path immediately in active session
        os.environ["PATH"] = str(LOCAL_BIN_DIR) + os.pathsep + os.environ["PATH"]
        
        return {"status": "success", "message": "FFmpeg and FFprobe installed successfully."}
    except Exception as e:
        logger.error(f"FFmpeg install error: {e}")
        raise HTTPException(status_code=500, detail=f"Installation failed: {str(e)}")


# Serve frontend static files
app.mount("/", StaticFiles(directory=str(FRONTEND_DIR), html=True), name="frontend")


if __name__ == "__main__":
    import uvicorn
    port = int(os.environ.get("PORT", 8829))
    uvicorn.run(app, host="0.0.0.0", port=port)
