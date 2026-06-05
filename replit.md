# Workspace

## Overview

pnpm workspace monorepo using TypeScript. Each package manages its own dependencies.

## Stack

- **Monorepo tool**: pnpm workspaces
- **Node.js version**: 24
- **Package manager**: pnpm
- **TypeScript version**: 5.9
- **API framework**: Express 5
- **Database**: PostgreSQL + Drizzle ORM
- **Validation**: Zod (`zod/v4`), `drizzle-zod`
- **API codegen**: Orval (from OpenAPI spec)
- **Build**: esbuild (CJS bundle)

## Key Commands

- `pnpm run typecheck` — full typecheck across all packages
- `pnpm run build` — typecheck + build all packages
- `pnpm --filter @workspace/api-spec run codegen` — regenerate API hooks and Zod schemas from OpenAPI spec
- `pnpm --filter @workspace/db run push` — push DB schema changes (dev only)
- `pnpm --filter @workspace/api-server run dev` — run API server locally

See the `pnpm-workspace` skill for workspace structure, TypeScript setup, and package details.

## Artifacts

### video-translator (port 23267, previewPath: /)
Arabic video translator app. Translates YouTube videos to Arabic in real-time.

**Features:**
- YouTube video playback with embedded player
- 3 translation engines: Google Translate (free), Pollinations AI (free), OpenAI GPT
- 2 transcription modes: YouTube captions (fast ~25s) or AI audio extraction (~60s)
- Arabic TTS via Microsoft Edge TTS (11 voices: Saudi, Egyptian, Iraqi, Kuwaiti)
- Speed slider from 1.0x to 20.0x (replaced auto-speed + preset buttons)
- YouTube cookies support (Netscape format) for bot-detection bypass
- 60-second segment pipeline with lookahead prefetching
- Progress bar showing pipeline stages

**Backend Pipeline:**
1. yt-dlp extracts audio or YouTube captions
2. OpenAI Whisper transcribes audio (if no captions)
3. Translation engine translates to Arabic
4. Edge TTS synthesizes Arabic audio
5. Audio played synchronized with paused video

**System Dependencies (all pip-installed in `.pythonlibs/`):**
- `yt-dlp` → `/home/runner/workspace/.pythonlibs/bin/yt-dlp`
- `edge-tts` → `/home/runner/workspace/.pythonlibs/bin/edge-tts`
- `faster-whisper` → local Whisper transcription (tiny model, no API key)
- `gemini-webapi` → Gemini via cookies (HanaokaYuzu library)
- `ffmpeg` → Nix system package via replit-runtime-path
- `python3` → `/home/runner/workspace/.pythonlibs/bin/python3`

**Important Notes:**
- Gemini translation uses cookies only (NO API key) via `translate_gemini.py`
- Audio transcription uses local faster-whisper via `transcribe.py` (tiny model)
- `edge-tts` absolute path hardcoded as first candidate in `getEdgeTTSBin()`
- `calcSuggestedRate` clamps to 1.0–20.0 (not 0.5–2.0)
- `yt-dlp` added to PATH via `pythonLibsPath` in processor.ts startup
