# 🚀 YTSave Pro - Ultra HD YouTube Downloader

[![Local-First](https://img.shields.io/badge/Local--First-Yes-green.svg)](#)
[![High Quality](https://img.shields.io/badge/Max--Quality-8K-red.svg)](#)
[![Concurrent](https://img.shields.io/badge/Concurrent--Downloads-3-orange.svg)](#)

A premium, self-sufficient YouTube downloader built for speed, quality, and privacy. This project features a high-performance concurrent download engine and a modern React interface.

---

## 🌟 Premium Features

- **💎 Ultra High Quality:** Supports 4K, 8K, and high-bitrate audio (MP3/WAV).
- **📂 Advanced Playlist Queue:** Lists every video in a playlist with individual and global progress tracking.
- **⚡ Concurrent Downloads:** Simultaneously downloads up to 3 videos for maximum efficiency.
- **✅ Selective Download:** Choose exactly which videos from a playlist you want to keep.
- **📁 Smart Organization:** Automatically sorts files into `Videos`, `Audio`, and `Playlists` folders.
- **🏷️ Automated Metadata:** Embeds thumbnails and tags directly into files with no extra clutter.
- **🛠️ Zero-Config Automation:** One-click `start.bat` for instant setup and launch.

---

## 🚀 Quick Start (Windows)

1. **Clone/Download** this repository.
2. Double-click **`start.bat`**.
3. The system will handle everything and open your browser to `http://localhost:8830`.

---

## 📋 Requirements

- **Python 3.10+**
- **Node.js & npm**
- **FFmpeg** (Required for high-quality merging) - [Setup Guide](./docs/INSTALLATION.md#ffmpeg-setup)

---

## 📖 Documentation

- [**Installation Guide**](./docs/INSTALLATION.md) - Complete setup walkthrough.
- [**Usage Guide**](./docs/USAGE.md) - How to use the Batch Queue and selective downloads.
- [**Architecture & Tech Stack**](./docs/ARCHITECTURE.md) - Detailed breakdown of the concurrent engine and networking.

---

## ⚙️ Port Map
- **UI:** `http://localhost:8830`
- **API:** `http://localhost:8829`
