# 🏗️ Architecture & Tech Stack

This document explains the technical implementation and design patterns used in YTSave Pro. This information is highly valuable for technical interviews and resume selection.

## 🛠️ Tech Stack
- **Backend:** Python (FastAPI)
- **Frontend:** React (TypeScript) + Vite
- **Engine:** `yt-dlp` (Media extraction)
- **Processing:** `FFmpeg` (Merging, transcoding, and metadata)
- **Communication:** WebSockets (Real-time state sync)

## 📡 Networking: WebSocket Sync
Unlike standard HTTP polling, YTSave Pro uses a persistent **WebSocket connection** for downloads. 
- **Efficiency:** Reduces overhead by maintaining a single open pipe for all progress data.
- **Latency:** Provides sub-millisecond updates for speed and ETA calculations.
- **Bi-directional:** The frontend sends a "start_batch" command, and the backend streams individual progress events for multiple files simultaneously.

## ⚡ Concurrency: The Semaphore Pattern
To prevent system crashes and network congestion, the backend implements an **Asynchronous Semaphore**.
- **Limit:** Set to `3` concurrent downloads.
- **Queueing:** If a playlist has 50 videos, 3 start immediately, and the remaining 47 wait in a non-blocking queue.
- **Logic:** `async with semaphore:` in Python's `asyncio` library manages the "lock" and "release" cycle automatically.

## 📂 Data Integrity & Organization
- **Atomic Operations:** Downloads are performed in temporary states before being moved to their final organized folders.
- **Post-Processing:** Custom `yt-dlp` post-processors are used to inject ID3 tags and AtomicParsley metadata for a premium local file experience.
- **Selective Extraction:** Uses `extract_flat` to quickly fetch playlist titles and thumbnails without the massive overhead of parsing full video data until the download actually starts.

## 🎨 UI/UX Design Principles
- **Asynchronous State Management:** Uses React `useState` and `useRef` to track individual video progress without re-rendering the entire list, ensuring smooth performance even with 100+ items.
- **Feedback Loops:** Provides multiple layers of feedback (Global bar, individual bars, speed labels, and connectivity dots).
