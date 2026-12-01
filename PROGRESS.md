# YanuDashboard — Project Context & Handoff Summary

**Last updated:** 2026-12-02  
**Repository:** `https://github.com/Shrxmy/YanuDashboard` (private, `main` branch)  
**Spec:** `docs/superpowers/specs/2026-12-02-yanu-dashboard-design.md`  
**Plan:** `docs/superpowers/plans/2026-12-02-yanu-dashboard.md`

---

## 1. Product Decisions Agreed With Owner

- **Core purpose:** Single-creator **Reels** (9:16 vertical video) publishing, previewing, and commenting dashboard.
- **Account scope:** Single creator account first (one connected profile per platform), structured cleanly (`platform_accounts` unique on `(platform, account_external_id)`) so multi-account/multi-user can be added later.
- **Platform priority:**
  - **Primary (v1 core):** YouTube Shorts, Instagram Reels, Facebook Reels.
  - **Optional (v1 secondary):** TikTok — no audited TikTok Direct Post app yet, so TikTok runs in unaudited Inbox/draft mode (`inbox_draft`) and explicitly reports that TikTok's public v2 API does not support third-party comment posting.
- **Hosting & storage:**
  - **Host:** Vercel (serverless).
  - **Database:** Lightweight **Neon Postgres (Free tier)** — stores *only* small metadata rows (5 tables: `platform_accounts`, `media_assets`, `posts`, `post_targets`, `api_keys`). **Never stores video files.**
  - **No permanent video storage:** Because Instagram/Facebook Graph APIs require a publicly accessible HTTPS `video_url` and Vercel has a ~4.5 MB request body limit, uploaded Reels use presigned direct-to-S3/R2 uploads (`/api/v1/media/presign` -> direct `PUT` -> `/api/v1/media/complete`) and are **automatically deleted from S3/R2** (`deleteStagedMedia`) once all target platforms finish ingesting them. Users/agents can also pass an external public `video_url` to skip staging.
- **AI harness connectors:** Claude, Antigravity, and other AI harnesses can **publish Reels directly** and **post comments** via:
  - Built-in Streamable HTTP MCP server at `/api/mcp` (`Authorization: Bearer <yanu_...>`)
  - Local stdio MCP bridge at `scripts/mcp-bridge.mjs` (supports uploading local MP4 files via presigned S3 before calling `publish_reel`)
  - Matching REST API under `/api/v1/*`
- **Design (`/unslop`):** Initial design built with the `/unslop` Dark Graphite studio direction (`#0f0f10` sidebar, `#141415` page, `#19191b` cards, `#232325` inputs, `#e57c3a` ember accent, `#ededed` primary buttons, `Geist` + `Geist Mono`, 4px grid, `lucide-react` 16px icons, zero emojis/glows/hue-gradients). Owner plans to review visually and tweak later.

---

## 2. Architecture & Technical Calls Made

1. **Async publish + poll-driven Instagram completion:** `POST /api/v1/posts` schedules `executePostTargets` via Next.js `after()` on Vercel; polling `GET /api/v1/posts/:id` (or MCP `get_post_status`) reports live status and idempotently finishes Instagram's 2-step container publish (`IN_PROGRESS` -> `FINISHED` -> `media_publish`) without requiring an extra paid queue service.
2. **Ephemeral live-fetched external posts:** Only YanuDashboard-created posts live in Neon Postgres. Recent platform posts are fetched live on demand, and `GET/POST /api/v1/comments` (plus MCP `list_comments`/`post_comment`) accept either a YanuDashboard `post_id` or a `(platform, remote_post_id)` pair.
3. **Zero-cloud `DEMO_MODE=true` fallback:** When `DATABASE_URL` and OAuth credentials are unset, the app automatically runs on a local JSON store (`.yanu-demo/store.json`) and mock platform adapters so the full UI, 9:16 previews, publish rail, comments, and MCP tools work immediately on `http://localhost:3000`.
4. **Offline-safe font & lint config:** `globals.css` uses `Geist` / `Geist Mono` with clean system fallbacks so `next build` works offline; `package.json` `"lint"` runs `tsc --noEmit` (ESLint 9 flat-config `@eslint/eslintrc` hoisting wasn't needed).
5. **Security:** OAuth tokens are encrypted at rest with AES-256-GCM (`TOKEN_ENCRYPTION_KEY`); API keys are stored only as SHA-256 hashes (`key_hash`) with `key_prefix`; web routes are protected by HMAC-SHA256 signed HTTP-only cookies verified in both Edge `src/middleware.ts` (Web Crypto) and Node routes (`src/lib/auth.ts`).

---

## 3. Current Status & Verification

- **All 8 implementation plan tasks:** Complete and merged to `main`.
- **Tests:** `30/30` Vitest tests passing (`pnpm test`).
- **Typecheck:** `tsc --noEmit` passing with 0 errors.
- **Build:** `next build` succeeding cleanly (all 19 routes + Edge middleware).

---

## 4. Remaining Next Steps (For Next Session on Windows)

1. **Independent code review (pending):** Run the final whole-branch review + `gpt-review` (`pi-review` MCP) before deploying to production—skipped prior to this handoff because the owner requested an immediate push to transfer to Windows.
2. **Visual inspection & `/unslop` tweaks:** Run `pnpm dev`, open `http://localhost:3000` (password `changeme-local-dev`), inspect Compose (9:16 previews), Posts & Comments, Connections, and AI Connectors in a browser, and refine layout/copy/styling based on owner feedback.
3. **Connect live credentials & deploy to Vercel:**
   - Provision Neon Postgres (`DATABASE_URL`) and run `pnpm db:push`.
   - Configure S3/R2 bucket (`S3_*` env vars) for temporary Reel staging with auto-cleanup.
   - Plug in Google OAuth (`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`) and Meta App (`META_APP_ID`, `META_APP_SECRET`) credentials, plus optional TikTok keys later.
   - Set strong `OWNER_PASSWORD`, `SESSION_SECRET`, `TOKEN_ENCRYPTION_KEY`, and `DEMO_MODE=false` in Vercel.
   - Generate a scoped API key in **AI connectors** and wire up Claude / Antigravity MCP config.
