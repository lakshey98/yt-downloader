# YTSave Pro - Technical Mandates

## Core Principles
1. **Local-First:** Zero reliance on third-party APIs. All logic must run on the user's hardware.
2. **Concurrency:** Always use `asyncio` and Semaphores for batch operations to ensure stability.
3. **Organized Storage:** Enforce strict folder structures (`Audio/`, `Videos/`, `Playlists/`).
4. **Premium UX:** High-fidelity feedback for all long-running processes.

## Architecture
- **Backend:** FastAPI with WebSocket for progress streaming.
- **Frontend:** React (TS) with atomic state updates for the download queue.
- **Engine:** yt-dlp + FFmpeg.

## Development Workflow
- **Automation:** The `start.bat` is the single source of truth for the environment setup.
- **Ports:** API (8829), UI (8830).

## Conventions
- Use WebSockets for any feature requiring real-time updates.
- Media post-processing must be handled via FFmpeg.
- All download paths must be absolute and resolved from the project root.
