# YanuDashboard

Single-creator Reels studio for composing once, previewing 9:16 frames across platforms, publishing to **YouTube Shorts**, **Instagram Reels**, **Facebook Reels** (plus optional **TikTok** unaudited Inbox drafts), managing comments, and connecting AI harnesses (**Claude** and **Antigravity**) via MCP or REST.

## Quick Start (Zero-Cloud Demo Mode)

```bash
cp .env.example .env.local
pnpm install
pnpm dev
```

Open `http://localhost:3000` and sign in with the `OWNER_PASSWORD` from `.env.local` (default: `changeme-local-dev`). When `DATABASE_URL` and OAuth keys are omitted, `DEMO_MODE=true` automatically activates with simulated adapters so you can test the composer, 9:16 previews, publishing rail, commenting, and MCP tools immediately.

## Production Setup (Vercel + Neon Free Tier + S3/R2)

1. **Neon Postgres (Free Tier):** Set `DATABASE_URL` and run `pnpm db:push`. Neon stores only lightweight metadata (encrypted OAuth tokens, captions, post IDs, and API key hashes) — never video files.
2. **Temporary Video Staging (Zero Permanent Storage):** Set `S3_ENDPOINT`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, and `S3_PUBLIC_BASE_URL` (e.g., Cloudflare R2 free tier or Neon Object Storage). Uploaded Reels bypass Vercel's 4.5 MB body limit via presigned direct uploads and are **automatically deleted from the bucket** once all selected platforms finish ingesting them.
3. **OAuth Apps:**
   - **YouTube Shorts:** `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` (callback: `<APP_URL>/api/oauth/youtube/callback`)
   - **Instagram Reels & Facebook Reels:** `META_APP_ID`, `META_APP_SECRET` (callbacks: `<APP_URL>/api/oauth/instagram/callback`, `<APP_URL>/api/oauth/facebook/callback`; requires an Instagram Business/Creator account linked to a Facebook Page)
   - **TikTok (Optional):** `TIKTOK_CLIENT_KEY`, `TIKTOK_CLIENT_SECRET` (callback: `<APP_URL>/api/oauth/tiktok/callback`; unaudited apps send Reels to TikTok Inbox drafts)
4. **Security Secrets:** Set strong values for `OWNER_PASSWORD`, `SESSION_SECRET`, and a 64-hex-character `TOKEN_ENCRYPTION_KEY`, and set `DEMO_MODE=false`.

## Connecting Claude or Antigravity (MCP)

Open **AI connectors** in the sidebar to generate a scoped bearer API key (`yanu_...`) and copy either:
- **Streamable HTTP MCP:** `<APP_URL>/api/mcp` with `Authorization: Bearer <key>`
- **Local stdio bridge:** `node scripts/mcp-bridge.mjs` (also supports uploading local MP4 files via presigned S3 upload before calling `publish_reel`)
