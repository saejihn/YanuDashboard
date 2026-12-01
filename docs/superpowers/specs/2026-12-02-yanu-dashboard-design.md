# YanuDashboard — Design Specification

**Date:** 2026-12-02  
**Status:** Ready for Approval  
**Scope:** Single-creator Reels publishing, previewing, commenting, and AI-harness studio hosted on Vercel. Primary platforms: **YouTube Shorts, Facebook Reels, and Instagram Reels**; **TikTok** included as an optional unaudited Inbox/draft integration.

---

## 1. Intent & Why

Publishing a single short-form vertical video (Reel) across YouTube Shorts, TikTok, Facebook Reels, and Instagram Reels normally means uploading the same file four times, re-checking caption/hashtag formatting in four different interfaces, and jumping between four apps to read and post comments.

**YanuDashboard** consolidates that loop into one studio:
- Compose once with a 9:16 video, description, and working hashtags.
- Preview how the Reel will look on all four platforms before publishing.
- Publish to all four platforms in one action with honest per-platform status.
- Read and post comments across platforms from one view.
- Connect AI harnesses (such as Claude and Antigravity) so an agent can publish a Reel to all platforms or post comments directly on the creator's behalf.

The first release targets **one creator account** (one connected channel/profile per platform), structured cleanly so multi-account or multi-user support can be added later without a rewrite.

---

## 2. Goals, Non-Goals, and Anti-Goals

### Goals
1. **Single-page Reels composer:** Upload or reference a 9:16 video, write a unified description and hashtag list (with optional per-platform overrides such as YouTube title or `#Shorts` tag), and select target platforms.
2. **Pre-publish platform previews:** Live 9:16 preview frames for YouTube Shorts, TikTok, Facebook Reels, and Instagram Reels showing the uploaded video frame, handle/channel overlay, caption truncation, hashtag highlighting, and safe-zone layout.
3. **One-click multi-platform publishing:** Publish to all selected platforms concurrently, tracking per-platform progress (`uploading`, `processing`, `published`, `inbox_draft`, `failed`), remote post URLs, and per-platform retry on partial failure.
4. **Cross-platform posts & commenting:** View posts published through YanuDashboard alongside fetched recent posts from connected platforms, read comments per platform, and post comments/replies where the platform API allows.
5. **OAuth connection management:** Connect, refresh, and disconnect Google/YouTube, TikTok, and Meta (Facebook Page + linked Instagram Professional account) with encrypted token storage.
6. **AI harness connectors:** Native MCP server (Streamable HTTP endpoint + optional local stdio bridge) and matching REST API authenticated with scoped bearer API keys, supporting direct publishing, previewing, listing posts, and posting comments.
7. **Crafted UI (`/unslop`):** Quiet, dark-graphite studio interface where the 9:16 platform preview frames carry the visual weight.

### Non-Goals (v1)
- Multi-user authentication, team roles, or multi-brand workspaces.
- In-browser video editing, trimming, caption burning, or server-side `ffmpeg` transcoding (creator uploads ready-to-post 9:16 MP4/MOV videos).
- Scheduled publishing queues / content calendars (publish immediately or save as draft in v1; scheduling can layer onto `posts.status` later).
- Full analytics dashboards (views/likes/comment counts may appear as quiet metadata when returned by platform APIs).

### Anti-Goals
- **Silent or misleading publish states:** Never report "Published" when a platform failed or when an unaudited TikTok app routed a video to the creator's TikTok Inbox/Drafts.
- **Plaintext secrets or client-leaked tokens:** OAuth tokens and API keys must never be stored in plaintext in the database or exposed to browser code.
- **Generic AI-slop UI:** No purple/blue gradients, glowing borders, emoji-decorated labels, or decorative filler stat cards.

---

## 3. Constraints & Platform API Realities

1. **YouTube Data API v3 (Google OAuth 2.0)**
   - Vertical videos (`9:16`, up to 60s–3m depending on YouTube Shorts rules) are uploaded via the resumable upload endpoint (`videos.insert`).
   - Requires a `title` (max 100 chars) and `description` (hashtags work inline; `#Shorts` is optionally appended).
   - Supports listing and posting comments (`commentThreads.list`, `commentThreads.insert`, `comments.insert`).
   - Subject to daily API quota limits (video upload consumes 1,600 units).

2. **TikTok Content Posting API (v2, OAuth 2.0 — Optional in v1)**
   - Scopes: `user.info.basic`, `video.list`, `video.upload`.
   - **Unaudited mode only in v1:** Because there is no audited TikTok Direct Post app yet, TikTok is treated as an optional target using unaudited Inbox (`inbox/video/init`) / `SELF_ONLY` draft delivery, labeled clearly as `Sent to TikTok Inbox`. Full Direct Post audit compliance UI (creator info queries, duet/stitch/comment toggles, commercial content disclosures) is deferred until an audited app exists.
   - **Comment constraint:** TikTok's public v2 API does not expose a general third-party endpoint for posting comments. The UI and AI connector responses will state this clearly and provide a direct link to the TikTok video rather than faking support.

3. **Facebook Graph API (Reels, Meta OAuth)**
   - Scopes: `pages_show_list`, `pages_read_engagement`, `pages_manage_posts`.
   - Publishes Reels to a Facebook Page via the Reels upload flow (hosted URL or binary upload) and supports reading/posting comments via `/{video-id}/comments`.

4. **Instagram Graph API (Reels, Meta OAuth)**
   - Requires an **Instagram Professional (Business or Creator) account** linked to a Facebook Page (`instagram_basic`, `instagram_content_publish`, `instagram_manage_comments`).
   - **Public URL requirement:** Instagram's `/{ig-user-id}/media` endpoint requires a publicly accessible HTTPS `video_url` (it does not accept raw local file uploads), followed by container status polling until `FINISHED`, then `/{ig-user-id}/media_publish`.
   - Supports reading and posting comments/replies via `/{ig-media-id}/comments`.

5. **Vercel Serverless & Media Staging**
   - **Hosting target:** Vercel (serverless functions with ~4.5 MB request body limit and bounded execution time).
   - **Presigned Direct-to-S3 Uploads:** Video files never pass through a Vercel API route body. Instead, both the web UI and `scripts/mcp-bridge.mjs` request a presigned upload URL (`POST /api/v1/media/presign`), upload the binary directly to S3-compatible object storage (Neon Object Storage, Cloudflare R2, or AWS S3), and confirm (`POST /api/v1/media/complete`) to create the `media_assets` row. This both bypasses Vercel's body limit and gives Instagram/Facebook Graph APIs the publicly accessible HTTPS `video_url` they require.
   - **Async Publish & Poll-Driven Completion *(our call)*:** Because YouTube binary uploads (streamed from S3) and Instagram's 2-step container processing (`media` -> poll `FINISHED` -> `media_publish`, often 30–120s) can exceed HTTP/MCP tool-call timeouts, `POST /api/v1/posts` and MCP `publish_reel` return immediately with the `post_id` and initial per-platform states while background work runs via Next.js `after()`. Polling `GET /api/v1/posts/:id` (or MCP `get_post_status`) both reports live status and idempotently advances any pending Instagram `processing` container to `media_publish` once ready—avoiding an extra paid queue service in v1.
   - AI harnesses and the web UI can also pass an existing public HTTPS `video_url` directly to skip uploading.

6. **Single-Owner Protection**
   - Because Meta and TikTok OAuth callbacks require HTTPS (and the app may be deployed publicly), the dashboard must be gated behind a simple single-owner login (`OWNER_PASSWORD` env var + HTTP-only signed session cookie) so unauthorized visitors cannot trigger posts or read connected accounts.

---

## 4. Approaches Considered

| Approach | Summary | Tradeoffs |
| --- | --- | --- |
| **1. Next.js Full-Stack + Lightweight Neon Postgres + Built-in MCP Server *(Selected)*** | Single TypeScript app (Next.js App Router + Tailwind), Drizzle ORM + Neon Postgres (5 lightweight tables), S3-compatible staging for Reels video URLs, built-in Streamable HTTP MCP endpoint + local stdio bridge + REST API. | One codebase and deployment; atomic encrypted OAuth token refresh; exact cross-platform post matching; clean path to multi-account later. Requires a Neon DB URL and an S3-compatible bucket (or public video URL) for Instagram/Facebook. |
| **2. Stateless Next.js + Local/Env Tokens + Separate Local MCP** | Store OAuth tokens in encrypted local files or env vars; fetch posts live from each platform and match heuristically by title/time. | Zero DB setup initially, but fragile token rotation, unreliable post matching when captions vary, no retry/audit state for AI posts, and painful to expand later. |
| **3. FastAPI (Python) Backend + React (Vite) Frontend + Neon Postgres** | Python backend for OAuth, publishing, and MCP; separate React SPA frontend. | Useful for heavy server-side `ffmpeg` processing, but splits into two runtimes, two deployments, and duplicated types—unnecessary overhead when uploading ready-made Reels. |

**Decision:** **Option 1** was chosen because it keeps the database minimal while reliably solving OAuth token refresh, cross-platform post linking, Instagram's hosted video URL requirement, and direct AI harness publishing in one cohesive TypeScript codebase.

---

## 5. System Architecture & Key Decisions

### Stack
- **Framework:** Next.js (App Router, TypeScript, `pnpm`)
- **Styling & Icons:** Tailwind CSS + `lucide-react`
- **Database:** Neon Postgres (`@neondatabase/serverless`) + Drizzle ORM
- **Validation:** `zod`
- **Media Storage:** S3-compatible client (`@aws-sdk/client-s3`) configured via env vars (`S3_ENDPOINT`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_PUBLIC_BASE_URL`) — works with Neon Object Storage, Cloudflare R2, or AWS S3.
- **MCP:** `@modelcontextprotocol/sdk` (Streamable HTTP transport at `/api/mcp` + thin stdio bridge `scripts/mcp-bridge.mjs` for Claude Desktop / Claude Code / Antigravity).

### Lightweight Neon Postgres Schema (5 Tables)
1. **`platform_accounts`**
   - `id` (uuid PK), `platform` (`youtube` | `tiktok` | `facebook` | `instagram`), `account_external_id`, `display_name`, `handle`, `avatar_url`, `access_token_enc`, `refresh_token_enc`, `token_expires_at`, `scopes`, `metadata_json` (e.g., Facebook Page ID, Instagram Business Account ID, TikTok publish mode), `status` (`connected` | `expired` | `error`), `created_at`, `updated_at`.
   - Unique index on `(platform, account_external_id)` (supports single account per platform in v1 and multi-account later).
2. **`media_assets`**
   - `id` (uuid PK), `filename`, `mime_type`, `size_bytes`, `duration_sec`, `width`, `height`, `storage_key`, `public_url`, `thumbnail_url`, `created_at`.
3. **`posts`**
   - `id` (uuid PK), `media_asset_id` (FK -> `media_assets.id`), `title`, `description`, `hashtags_json` (string array), `platform_overrides_json` (per-platform title/description/privacy/shorts-tag overrides), `source` (`web` | `mcp` | `api`), `status` (`draft` | `publishing` | `published` | `partial_failure` | `failed`), `created_at`, `updated_at`.
4. **`post_targets`**
   - `id` (uuid PK), `post_id` (FK -> `posts.id`), `platform`, `platform_account_id` (FK -> `platform_accounts.id`), `remote_post_id`, `remote_url`, `status` (`pending` | `uploading` | `processing` | `published` | `inbox_draft` | `failed`), `error_message`, `published_at`, `updated_at`.
5. **`api_keys`**
   - `id` (uuid PK), `name`, `key_prefix`, `key_hash` (SHA-256 of raw key), `scopes_json` (`posts:read`, `posts:write`, `comments:write`), `last_used_at`, `revoked_at`, `created_at`.

### Security & Token Handling
- OAuth `access_token` and `refresh_token` are encrypted at rest with **AES-256-GCM** using a 32-byte `TOKEN_ENCRYPTION_KEY` env var (never persisted in Postgres).
- OAuth callbacks verify CSRF `state` (and PKCE `code_verifier` for TikTok/Google) stored in short-lived HTTP-only cookies.
- Web UI routes and internal mutations require a valid owner session cookie (signed with `SESSION_SECRET`, unlocked via `OWNER_PASSWORD`).
- AI harness endpoints (`/api/mcp` and `/api/v1/*`) authenticate via `Authorization: Bearer <yanu_...>` checked against `api_keys.key_hash` (with timing-safe comparison) and enforce scopes.

### Hashtag & Caption Formatting Rules
- Creator writes a description and adds hashtags (either inline `#tag` or in the dedicated hashtag chip input; normalized to strip spaces/leading `#` duplicates and preserve alphanumeric/underscore tags).
- Per-platform formatter produces the exact outgoing payload:
  - **YouTube Shorts:** `title` (auto-derived from first line of description if omitted, capped at 100 chars; optional `#Shorts` suffix), `description` + normalized hashtags (notes that YouTube displays the first 3 hashtags above the title).
  - **TikTok:** Caption + normalized hashtags (2,200-char limit, shows live remaining count).
  - **Instagram Reels:** Caption + normalized hashtags (2,200-char limit, warns if > 30 hashtags).
  - **Facebook Reels:** Description + normalized hashtags.

### External Posts & Demo Mode *(our call)*
- **External platform posts stay ephemeral:** To keep Neon Postgres very light, only posts created through YanuDashboard are stored in `posts` and `post_targets`. Recent posts from each connected platform are fetched live on demand in the Posts & Comments view. Comment endpoints and MCP tools accept **either** a YanuDashboard `post_id` **or** a `(platform, remote_post_id)` pair so you can comment on any post, whether or not it was created inside YanuDashboard.
- **Zero-cloud `DEMO_MODE=true`:** When `DEMO_MODE=true` and `DATABASE_URL` or S3 env vars are omitted, the app falls back to a local JSON/file store and mock platform adapters so the full UI, 9:16 previews, publish status flow, commenting, and MCP tools can be exercised locally before connecting Neon, S3, or live OAuth apps. When `DATABASE_URL` and S3 env vars are set, it uses Neon Postgres and S3 automatically.

### Platform Adapter Layer
- Every platform implements a shared `PlatformAdapter` interface:
  - `getAuthUrl`, `exchangeCode`, `refreshToken`
  - `publishReel(account, media, formattedPost)`
  - `checkPublishStatus?(account, target)` (used for Instagram container polling & completion)
  - `listRecentPosts(account, limit)`
  - `listComments(account, remotePostId)`
  - `postComment(account, remotePostId, text, parentCommentId?)`
- When a platform's OAuth client credentials are not yet configured in `.env`, the Connections screen shows `Not configured` with setup guidance.

### AI Harness Connectors (Claude & Antigravity)
- **Streamable HTTP MCP server** at `/api/mcp` (bearer-authenticated).
- **Local stdio MCP bridge** (`scripts/mcp-bridge.mjs`) that forwards MCP tool calls to `YANU_API_URL/api/mcp` with `YANU_API_KEY` and supports uploading a local video file via the presigned S3 flow (`presign` -> direct PUT -> `complete`) before calling `publish_reel`.
- **REST API** (`/api/v1/*`) sharing the same service layer:
  - `GET /api/v1/platforms`
  - `POST /api/v1/media/presign` & `POST /api/v1/media/complete`
  - `POST /api/v1/posts/preview`
  - `POST /api/v1/posts` (creates & starts async publish unless `publish: false`)
  - `GET /api/v1/posts` (YanuDashboard posts + optional `?include_remote=true`)
  - `GET /api/v1/posts/:id` (returns per-platform status & advances pending Instagram containers)
  - `GET /api/v1/comments` & `POST /api/v1/comments` (accepts either `post_id` or `platform` + `remote_post_id`)
- **MCP Tools:**
  - `list_connected_platforms` — returns connected platforms, handles, and capabilities (e.g., TikTok optional/inbox mode & comment support).
  - `preview_reel` — validates and returns formatted titles, captions, hashtags, and warnings for each platform.
  - `publish_reel` — accepts `video_url` (or `media_asset_id`), `description`, `hashtags`, optional `title`, `platforms` (defaults to connected primary platforms), and optional per-platform `overrides`; starts direct publish and returns `post_id` plus initial per-platform status.
  - `get_post_status` — polls per-platform publish progress, advances pending Instagram container completion, and returns final remote URLs or errors.
  - `list_posts` — lists YanuDashboard posts and optionally live-fetched recent posts from connected platforms.
  - `list_comments` — fetches comments by `post_id` or `(platform, remote_post_id)`.
  - `post_comment` — posts a comment or reply by `post_id` (across specified platforms) or `(platform, remote_post_id)`.

---

## 6. UI & Visual Direction (`/unslop`)

### Five-Line Direction
- **Product:** A single-creator Reels studio for composing, previewing, publishing, and commenting across YouTube Shorts, TikTok, Facebook Reels, and Instagram Reels.
- **Character:** `calm, exact, studio-quiet`
- **World:** An editing suite and broadcast desk at dusk — neutral dark graphite surfaces, quiet hairline rules, and realistic 9:16 mobile video frames carrying the color.
- **Moments:**
  1. The **4-up 9:16 Platform Preview Strip** (YouTube Shorts, TikTok, Facebook Reels, Instagram Reels) rendering the actual video frame with authentic platform overlays, safe-zone boundaries, and live caption/hashtag truncation.
  2. The **Per-Platform Publish & Status Rail** showing live progress dots, exact delivery states, and direct platform links.
- **Signature:** A quiet **9:16 safe-zone & live platform status rail** paired with tabular monospace counters (duration, character count, hashtag count).

### Design Tokens
- **Palette (Dark Graphite ramp):**
  - Sidebar / deepest surface: `#0f0f10`
  - Page background: `#141415`
  - Card surface: `#19191b`
  - Raised / input / active row: `#232325`
  - Hairline borders: `rgba(237, 237, 237, 0.08)`
  - Text: primary `#ededed`, secondary `#a1a1a6`, muted `#85858b`
  - Accent: `#e57c3a` (ember amber — used sparingly for active selection, live publish state, and key indicators; primary button uses off-white `#ededed` with `#141415` text for crisp studio contrast)
  - Semantic: positive `#4cc38a`, negative `#e5484d`, warning `#e5a93a`
- **Typography:** `Geist` (interface) + `Geist Mono` (counts, durations, timestamps, API key prefixes). Weights `400` and `500` (`600` rare). Sentence case everywhere; no uppercase tracked labels, no italics, `tabular-nums` on all numbers.
- **Spacing & Layout:** Strict 4px grid. Left sidebar `240px`, fluid main workspace capped at `1440px`, page padding `24px–32px`. Icons: `lucide-react`, `16px`, stroke `1.5`, muted/secondary text color. No emojis anywhere in UI chrome.
- **Motion:** Single easing curve `cubic-bezier(0.22, 1, 0.36, 1)`, 120–180ms for controls, no looping animations except genuine in-flight upload/publish indicators.

### Navigation & Screens
1. **Compose (default):**
   - Left column: Video dropzone / URL input (with 9:16 metadata readout: resolution, duration, file size), Title (for YouTube), Description textarea, Hashtag chip input, Platform selector toggles (with connection status dots), collapsible per-platform override tabs, and primary `Publish Reel` + secondary `Save draft` actions.
   - Right column: Live 4-up (or 2x2) **9:16 Platform Preview Strip** for YouTube Shorts, TikTok, Facebook Reels, and Instagram Reels, with a toggleable safe-zone overlay and live preview of formatted captions and hashtags.
2. **Posts & Comments:**
   - Unified feed of published Reels (and synced platform posts) with per-platform status badges and direct links.
   - Selecting a post opens its per-platform comment panel where the creator reads comments and submits new comments or replies (showing an honest notice + external link for TikTok).
3. **Connections:**
   - Four quiet platform cards (YouTube, TikTok, Facebook, Instagram) with OAuth Connect / Reconnect / Disconnect controls, connected handle, token expiry timestamp, and required-setup checklist (e.g., IG Business account linked to FB Page, TikTok audit status).
4. **AI Connectors:**
   - Generate and revoke scoped API keys (raw key shown once on creation).
   - Ready-to-copy MCP configuration snippets for **Claude Desktop / Claude Code** and **Antigravity** (both Streamable HTTP and stdio bridge).
   - Quick REST API reference and recent AI-triggered post log.

---

## 7. Left to the Builder

- Exact Next.js directory layout, Drizzle migration files, and S3 presigned-upload vs. server-proxy upload mechanics (subject to video file size limits on the hosting target).
- Exact OAuth state/PKCE cookie encoding and token refresh lock/retry handling.
- Exact 9:16 preview overlay CSS proportions and video frame scrubbing/thumbnail extraction in the browser.
- Automated test suite layout (unit tests for hashtag/caption formatters, encryption round-trips, platform adapter contracts, and MCP tool handlers).
