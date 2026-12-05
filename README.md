# YanuDashboard

A single-creator Reels studio for composing once and publishing across **YouTube Shorts**, **Facebook Reels**, and **Instagram Reels** (plus optional **TikTok** Inbox drafts) — with unified video management, first comments, per-platform metrics, and MCP/REST connectors for **Claude** and **Antigravity**.

## Features

- **Compose & Schedule:** Upload a 9:16 Reel once, preview per-platform framing and captions, optionally attach a **first comment**, and publish immediately or schedule per platform.
- **Posts & Video Management:** Track studio posts and external videos from all connected accounts, filter and reply to comments per platform, edit or delete live videos, and automatically detect videos removed on a platform.
- **Metrics:** Channel-wide and per-platform (**All / YouTube / Facebook / Instagram**) summary tiles with 28-day trends, share of views, sortable video performance table, and all-time per-video views charts.
- **Zero Permanent Video Storage:** Uploads go directly to S3-compatible staging via presigned URLs (bypassing Vercel's 4.5 MB limit) and are deleted automatically once all target platforms finish ingesting them.
- **AI Connectors (MCP & REST):** Generate scoped bearer API keys (`yanu_...`) for streamable HTTP MCP (`/api/mcp`), local stdio MCP (`scripts/mcp-bridge.mjs`), or REST (`/api/v1/*`).

## Tech Stack

- **Framework:** Next.js 15 (App Router), React 19, TypeScript, Tailwind CSS v4
- **Database:** Neon Postgres + Drizzle ORM (falls back to local zero-cloud demo mode when `DATABASE_URL` is empty)
- **Storage:** S3-compatible object storage (Cloudflare R2 / Neon Object Storage / AWS S3)
- **Testing:** Vitest

## Quick Start (Local Demo Mode)

```bash
cp .env.example .env.local
pnpm install
pnpm dev
```

Open `http://localhost:3000` and sign in with `OWNER_PASSWORD` from `.env.local` (default: `changeme-local-dev`).

When `DATABASE_URL` is unset, `DEMO_MODE=true` activates automatically with simulated platform adapters so you can test composing, previews, publishing, comments, metrics, and MCP tools with no external credentials.

## Production Setup

### 1. Environment Variables

Copy `.env.example` and configure the following in Vercel (or `.env.local` for local production testing):

| Category | Variables | Notes |
| --- | --- | --- |
| **App & Auth** | `NEXT_PUBLIC_APP_URL`, `OWNER_PASSWORD`, `SESSION_SECRET`, `TOKEN_ENCRYPTION_KEY`, `DEMO_MODE=false` | `TOKEN_ENCRYPTION_KEY` must be a 64-character hex string. |
| **Database** | `DATABASE_URL` | Neon Postgres connection string. Stores encrypted OAuth tokens, post metadata, and metric snapshots (never video files). |
| **Video Staging (S3/R2)** | `S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_PUBLIC_BASE_URL` | Temporary staging bucket; objects are deleted after publish completes. |
| **YouTube** | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Enable **YouTube Data API v3** and **YouTube Analytics API** (`yt-analytics.readonly`). Callback: `<APP_URL>/api/oauth/youtube/callback`. |
| **Facebook & Instagram** | `META_APP_ID`, `META_APP_SECRET`, `META_CONFIG_ID` | Uses **Facebook Login for Business** with a **User access token** configuration covering Pages, Instagram, comments, and insights permissions. Callbacks: `<APP_URL>/api/oauth/facebook/callback` and `<APP_URL>/api/oauth/instagram/callback`. |
| **TikTok (Optional)** | `TIKTOK_CLIENT_KEY`, `TIKTOK_CLIENT_SECRET` | Callback: `<APP_URL>/api/oauth/tiktok/callback`. Unaudited apps send Reels to TikTok Inbox drafts. |
| **Scheduler / Cron** | `CRON_SECRET` | Bearer token protecting `/api/cron/publish-scheduled`. |

### 2. Scheduled Publishing & Background Sync

Vercel's free plan runs `vercel.json` crons once daily. For 5-minute scheduled publishing and Instagram container finalization, point an external scheduler (e.g., `cron-job.org`) at:

```text
GET <APP_URL>/api/cron/publish-scheduled
Authorization: Bearer <CRON_SECRET>
```

## Connecting Claude or Antigravity (MCP)

Open **AI Connectors** in the sidebar to create a scoped bearer key (`yanu_...`), then connect via either:

- **Streamable HTTP MCP:** `<APP_URL>/api/mcp` with `Authorization: Bearer <key>`
- **Local stdio bridge:** `node scripts/mcp-bridge.mjs` (supports uploading local MP4 files via presigned S3 upload before publishing)

## Scripts

| Command | Description |
| --- | --- |
| `pnpm dev` | Start local development server |
| `pnpm build` | Build production bundle |
| `pnpm lint` | Run TypeScript typecheck (`tsc --noEmit`) |
| `pnpm test` | Run Vitest unit and API test suite |
| `pnpm mcp:bridge` | Start local stdio MCP bridge |
