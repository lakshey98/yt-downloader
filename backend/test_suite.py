import sys
import os
import shutil
import threading
import time
import urllib.request
import urllib.parse
import json
import asyncio
from pathlib import Path

# Ensure backend directory is in sys.path
sys.path.insert(0, str(Path(__file__).parent.resolve()))

import main
main.PUBLIC_MODE = True

from main import app, get_ffmpeg_status, LOCAL_BIN_DIR, DOWNLOAD_DIR

PORT = 8821
BASE_URL = f"http://127.0.0.1:{PORT}"
WS_URL = f"ws://127.0.0.1:{PORT}/ws/download"

def run_server():
    import uvicorn
    uvicorn.run(app, host="127.0.0.1", port=PORT, log_level="warning")

def test_system_status():
    print("\n[TEST] Querying /api/system-status...")
    url = f"{BASE_URL}/api/system-status"
    req = urllib.request.Request(url)
    with urllib.request.urlopen(req) as response:
        assert response.status == 200
        data = json.loads(response.read().decode('utf-8'))
        assert data["status"] == "online"
        assert "yt_dlp_version" in data
        assert "ffmpeg" in data
        assert "storage_dir" in data
        print(f"-> SUCCESS. FFmpeg: '{data['ffmpeg']}', version: '{data['yt_dlp_version']}'")

def test_get_video_info():
    print("\n[TEST] Querying /api/info with test URL...")
    test_url = "https://www.youtube.com/watch?v=dQw4w9WgXcQ"
    url = f"{BASE_URL}/api/info?url={urllib.parse.quote(test_url)}"
    req = urllib.request.Request(url)
    with urllib.request.urlopen(req) as response:
        assert response.status == 200
        data = json.loads(response.read().decode('utf-8'))
        assert "title" in data
        assert "thumbnail" in data
        assert "duration" in data
        assert data["is_playlist"] is False
        print(f"-> SUCCESS. Title: '{data['title']}'")

def test_install_ffmpeg():
    print("\n[TEST] Querying /api/install-ffmpeg...")
    url = f"{BASE_URL}/api/install-ffmpeg"
    req = urllib.request.Request(url, data=b"") # POST request
    req.add_header("X-Admin-Key", "ytsavepro-secret-key")
    with urllib.request.urlopen(req) as response:
        assert response.status == 200
        data = json.loads(response.read().decode('utf-8'))
        assert data["status"] == "success"
        assert "message" in data
        print(f"-> SUCCESS. Response: '{data['message']}'")

def test_ffmpeg_detection():
    print("\n[TEST] Verifying get_ffmpeg_status function...")
    status = get_ffmpeg_status()
    assert status in ["installed", "missing"]
    print(f"-> SUCCESS. FFmpeg status: '{status}'")

async def test_websocket_connect_async():
    print("\n[TEST] Verifying WebSocket connection and handshake...")
    import websockets
    async with websockets.connect(WS_URL) as websocket:
        print("-> WebSocket connection established successfully!")
        print("-> WebSocket handshake verified.")

def test_websocket_connect():
    loop = asyncio.new_event_loop()
    asyncio.set_event_loop(loop)
    loop.run_until_complete(test_websocket_connect_async())
    loop.close()

def test_ssrf_blocking():
    print("\n[TEST] Querying /api/info with malicious SSRF URL...")
    ssrf_urls = [
        "http://localhost:8829/api/system-status",
        "http://127.0.0.1/index.html",
        "http://169.254.169.254/latest/meta-data/"
    ]
    for ssrf_url in ssrf_urls:
        url = f"{BASE_URL}/api/info?url={urllib.parse.quote(ssrf_url)}"
        req = urllib.request.Request(url)
        try:
            with urllib.request.urlopen(req) as response:
                assert False, f"Allowed SSRF URL: {ssrf_url}"
        except urllib.error.HTTPError as e:
            assert e.code == 400
            body = json.loads(e.read().decode('utf-8'))
            assert "detail" in body
            assert "Access denied" in body["detail"] or "internal network" in body["detail"]
    print("-> SUCCESS. Blocked all internal metadata and loopback addresses.")

def test_public_mode_protection():
    print("\n[TEST] Testing administrative access controls in Public Mode...")
    url = f"{BASE_URL}/api/install-ffmpeg"
    req = urllib.request.Request(url, data=b"") # POST
    try:
        with urllib.request.urlopen(req) as response:
            assert False, "Allowed admin endpoint without key in public mode"
    except urllib.error.HTTPError as e:
        assert e.code == 403
        body = json.loads(e.read().decode('utf-8'))
        assert "Access denied" in body["detail"]

    req_wrong = urllib.request.Request(url, data=b"")
    req_wrong.add_header("X-Admin-Key", "wrong-secret-key")
    try:
        with urllib.request.urlopen(req_wrong) as response:
            assert False, "Allowed admin endpoint with incorrect key in public mode"
    except urllib.error.HTTPError as e:
        assert e.code == 403

    req_correct = urllib.request.Request(url, data=b"")
    req_correct.add_header("X-Admin-Key", "ytsavepro-secret-key")
    with urllib.request.urlopen(req_correct) as response:
        assert response.status == 200
        data = json.loads(response.read().decode('utf-8'))
        assert data["status"] == "success"
    print("-> SUCCESS. Admin endpoints are fully protected and authorize with X-Admin-Key.")

def test_rate_limiting():
    print("\n[TEST] Verifying API rate limiter...")
    url = f"{BASE_URL}/api/system-status"
    rate_limited = False
    for i in range(25):
        req = urllib.request.Request(url)
        try:
            with urllib.request.urlopen(req) as response:
                pass
        except urllib.error.HTTPError as e:
            if e.code == 429:
                rate_limited = True
                break
    assert rate_limited, "Rate limiter did not trigger after 25 rapid requests"
    print("-> SUCCESS. Rate limiting correctly blocked excessive requests (429).")

if __name__ == "__main__":
    print("==================================================")
    print("           YTSave Pro Integration Test Suite       ")
    print("==================================================")
    
    # 1. Start uvicorn server in a daemon thread
    print(f"[*] Starting local test server on port {PORT}...")
    server_thread = threading.Thread(target=run_server, daemon=True)
    server_thread.start()
    
    # Allow uvicorn to bind to port
    time.sleep(2)
    
    # 2. Run tests
    try:
        test_system_status()
        test_get_video_info()
        test_install_ffmpeg()
        test_ffmpeg_detection()
        test_websocket_connect()
        test_ssrf_blocking()
        test_public_mode_protection()
        test_rate_limiting()
        print("\n==================================================")
        print("          ALL USE CASE TESTS PASSED SUCCESSFULLY! ")
        print("==================================================")
        sys.exit(0)
    except AssertionError as e:
        print(f"\n[FAIL] Test assertion failed: {e}")
        sys.exit(1)
    except Exception as e:
        print(f"\n[ERROR] Test encountered an unexpected error: {e}")
        sys.exit(2)
