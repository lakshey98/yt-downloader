import os
import shutil
import subprocess
import requests
import json
import time

def log(msg):
    print(f"[*] {msg}")

def error(msg):
    print(f"[!] ERROR: {msg}")

def check_env():
    log("Checking environment...")
    if not shutil.which("python"):
        error("Python not found")
        return False
    if not shutil.which("node"):
        error("Node.js not found")
        return False
    log("Environment OK")
    return True

def test_backend_live():
    log("Testing Backend API reachability...")
    try:
        r = requests.get("http://127.0.0.1:8829/")
        if r.status_code == 200:
            log("Backend API is ONLINE")
            return True
        else:
            error(f"Backend returned status {r.status_code}")
    except Exception as e:
        error(f"Backend is OFFLINE: {e}")
    return False

def audit_file_structure():
    log("Auditing project structure...")
    required_paths = [
        "backend/main.py",
        "frontend/src/App.tsx",
        "start.bat",
        "README.md",
        "downloads"
    ]
    for path in required_paths:
        if not os.path.exists(path):
            error(f"Missing required file: {path}")
            return False
    log("File structure OK")
    return True

def run_audit():
    print("\n" + "="*40)
    print("      YTSAVE PRO - SYSTEM AUDIT")
    print("="*40)
    
    env_ok = check_env()
    files_ok = audit_file_structure()
    api_ok = test_backend_live()
    
    print("\n" + "="*40)
    if env_ok and files_ok and api_ok:
        print("   >>> SYSTEM STATUS: HEALTHY <<<")
    else:
        print("   >>> SYSTEM STATUS: ISSUES FOUND <<<")
    print("="*40 + "\n")

if __name__ == "__main__":
    run_audit()
