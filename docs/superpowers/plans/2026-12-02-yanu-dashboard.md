# YanuDashboard Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build YanuDashboard — a Vercel-hosted, single-creator Reels publishing, 9:16 previewing, commenting, and AI-harness (MCP + REST) studio for YouTube Shorts, Facebook Reels, and Instagram Reels, with TikTok as an optional unaudited Inbox/draft integration.

**Architecture:** Single Next.js App Router (TypeScript + Tailwind CSS) application using Drizzle ORM with Neon Postgres (5 tables) and a zero-cloud local JSON/file fallback when `DEMO_MODE=true`. Videos upload via presigned direct-to-S3 URLs to bypass Vercel's 4.5 MB body limit and provide Instagram/Facebook with public HTTPS URLs; publishing runs asynchronously via Next.js `after()` with idempotent poll-driven completion for Instagram containers. AI harnesses (Claude, Antigravity) connect through a bearer-authenticated Streamable HTTP MCP server (`/api/mcp`), a matching REST API (`/api/v1/*`), and a local stdio MCP bridge (`scripts/mcp-bridge.mjs`).

**Tech Stack:** Next.js (App Router, TypeScript), Tailwind CSS, `lucide-react`, Drizzle ORM + `@neondatabase/serverless`, `@aws-sdk/client-s3` + `@aws-sdk/s3-request-presigner`, `@modelcontextprotocol/sdk`, `zod`, `vitest`, `pnpm`.

**Spec:** [docs/superpowers/specs/2026-12-02-yanu-dashboard-design.md](../specs/2026-12-02-yanu-dashboard-design.md)

## Global Constraints

- Package manager: `pnpm`. Target runtime: Node 20+ on Vercel serverless.
- Single-owner access control: web UI and internal mutations require an HMAC-signed HTTP-only owner session cookie (`OWNER_PASSWORD` + `SESSION_SECRET`); `/api/mcp` and `/api/v1/*` accept scoped `Authorization: Bearer <yanu_...>` API keys (or owner session for web UI calls).
- Secrets at rest: OAuth `access_token` and `refresh_token` encrypted with AES-256-GCM (`TOKEN_ENCRYPTION_KEY`); API keys stored only as SHA-256 `key_hash` with `key_prefix`. Never log or return raw tokens.
- Primary v1 platforms: **YouTube Shorts**, **Facebook Reels**, **Instagram Reels**. **TikTok** is optional unaudited Inbox (`inbox_draft` / `SELF_ONLY`) only; TikTok commenting must explicitly return an unsupported status with a direct external link.
- `/unslop` visual direction: Dark Graphite ramp (`#0f0f10` sidebar, `#141415` bg, `#19191b` card, `#232325` raised, `rgba(237,237,237,0.08)` hairlines, `#ededed` / `#a1a1a6` / `#85858b` text), accent `#e57c3a`, primary button `#ededed` with `#141415` text, `Geist` + `Geist Mono`, weights 400–500 (600 rare), sentence case everywhere, 4px spacing grid, `lucide-react` 16px stroke 1.5, zero emojis/glows/hue-gradients, `tabular-nums`, `cubic-bezier(0.22, 1, 0.36, 1)`.

## Review Focus

1. **Tampered/invalid encryption key or corrupted token ciphertext** — must throw a clear decryption error and never leak partial plaintext or crash unrelated platforms (pinned in Task 1).
2. **Mixed inline `#hashtags` in description + chip hashtags + >30 Instagram hashtags + >100-char YouTube titles** — must deduplicate cleanly without double `##`, truncate YouTube titles safely, and surface Instagram's >30 hashtag warning without failing (pinned in Task 3).
3. **TikTok unaudited Inbox delivery & comment posting** — `publishReel` must record status `inbox_draft` (never `published`), and `postComment` must return a structured `UNSUPPORTED_BY_PLATFORM` error with the video URL (pinned in Task 4).
4. **Partial multi-platform publish failure & Instagram container completion on poll** — if one platform fails, others still complete (`partial_failure`); polling `pollAndAdvancePostStatus` must idempotently advance an Instagram `processing` container to `published` when `FINISHED` (pinned in Task 5).
5. **Scoped API key enforcement & ephemeral external-post commenting** — an API key with only `posts:read` must be rejected with `403` on `publish_reel` / `POST /api/v1/posts`, and `POST /api/v1/comments` must work for both a YanuDashboard `post_id` and an ephemeral `(platform, remote_post_id)` pair (pinned in Tasks 5 & 6).

---

## File Structure Overview

- **Core & Auth:** `src/lib/env.ts`, `src/lib/crypto.ts`, `src/lib/auth.ts`
- **Database & Store:** `src/db/schema.ts`, `src/db/index.ts`, `drizzle.config.ts`, `src/lib/store/{types,postgres,local-demo,index}.ts`
- **Platforms & OAuth:** `src/lib/platforms/{types,formatter,youtube,facebook,instagram,tiktok,demo,index}.ts`, `src/app/api/oauth/[platform]/{start,callback}/route.ts`
- **Media & Services:** `src/lib/media/s3.ts`, `src/lib/services/{publish,comments}.ts`
- **API & MCP:** `src/app/api/auth/{login,logout,session}/route.ts`, `src/app/api/keys/{route,[id]/route}.ts`, `src/app/api/v1/{platforms,media/presign,media/complete,posts,posts/preview,posts/[id],posts/[id]/retry,comments}/route.ts`, `src/lib/mcp/server.ts`, `src/app/api/mcp/route.ts`, `scripts/mcp-bridge.mjs`
- **UI (`/unslop`):** `src/app/{layout,globals.css,page,login/page,posts/page,connections/page,connectors/page}.tsx`, `src/components/shell/studio-shell.tsx`, `src/components/compose/{reel-composer,platform-preview-strip}.tsx`, `src/components/posts/posts-workspace.tsx`, `src/components/connections/connections-panel.tsx`, `src/components/connectors/ai-connectors-panel.tsx`

---

### Task 1: Project Scaffold, Env Config, Crypto & Owner/API-Key Auth

**Files:**
- Create: `package.json`, `tsconfig.json`, `next.config.ts`, `vitest.config.ts`, `postcss.config.mjs`, `.gitignore`, `.env.example`
- Create: `src/lib/env.ts`, `src/lib/crypto.ts`, `src/lib/auth.ts`
- Test: `tests/lib/crypto.test.ts`, `tests/lib/auth.test.ts`

**Interfaces:**
- Produces:
  - `src/lib/env.ts`: `getEnv()`, `isDemoMode(): boolean`, `hasDatabase(): boolean`, `hasS3(): boolean`
  - `src/lib/crypto.ts`: `encryptToken(plaintext: string, keyHex?: string): string`, `decryptToken(payload: string, keyHex?: string): string`, `generateApiKey(): { raw: string; prefix: string; hash: string }`, `hashApiKey(raw: string): string`, `verifyHashTimingSafe(raw: string, expectedHash: string): boolean`
  - `src/lib/auth.ts`: `ApiScope = "posts:read" | "posts:write" | "comments:write"`, `createOwnerSessionCookieValue(secret?: string): string`, `verifyOwnerSessionCookieValue(value: string | undefined, secret?: string): boolean`, `requireOwnerSession(req: Request): boolean`, `extractBearerToken(req: Request): string | null`

- [ ] **Step 1: Initialize Git repo and Next.js + TypeScript + Tailwind + Vitest workspace with `pnpm`**
  Initialize `git init`, create `package.json` with scripts (`dev`, `build`, `start`, `lint`, `test`, `db:generate`, `db:push`), install dependencies (`next`, `react`, `react-dom`, `lucide-react`, `zod`, `drizzle-orm`, `@neondatabase/serverless`, `@aws-sdk/client-s3`, `@aws-sdk/s3-request-presigner`, `@modelcontextprotocol/sdk`, `clsx`, `tailwind-merge`) and devDependencies (`typescript`, `@types/node`, `@types/react`, `@types/react-dom`, `tailwindcss`, `@tailwindcss/postcss`, `vitest`, `drizzle-kit`, `eslint`, `eslint-config-next`), and write `tsconfig.json`, `next.config.ts`, `vitest.config.ts`, `postcss.config.mjs`, `.gitignore`, and `.env.example`.

- [ ] **Step 2: Write failing tests for crypto & auth**
  Create `tests/lib/crypto.test.ts` and `tests/lib/auth.test.ts`:
  ```ts
  // tests/lib/crypto.test.ts
  it("encrypts and decrypts OAuth tokens round-trip with AES-256-GCM", () => {
    const key = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
    const enc = encryptToken("ya29.secret-token", key);
    expect(enc).not.toContain("ya29.secret-token");
    expect(decryptToken(enc, key)).toBe("ya29.secret-token");
  });
  it("throws on tampered ciphertext or wrong key without leaking plaintext", () => {
    const key = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
    const wrongKey = "fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210";
    const enc = encryptToken("secret", key);
    expect(() => decryptToken(enc, wrongKey)).toThrow();
    expect(() => decryptToken(enc.slice(0, -4) + "aaaa", key)).toThrow();
  });
  it("generates yanu_ prefixed API keys and verifies hashes timing-safely", () => {
    const { raw, prefix, hash } = generateApiKey();
    expect(raw.startsWith("yanu_")).toBe(true);
    expect(prefix).toBe(raw.slice(0, 12));
    expect(verifyHashTimingSafe(raw, hash)).toBe(true);
    expect(verifyHashTimingSafe(raw + "x", hash)).toBe(false);
  });

  // tests/lib/auth.test.ts
  it("creates and verifies signed owner session cookie and rejects tampered tokens", () => {
    const cookie = createOwnerSessionCookieValue("test-secret-32-bytes-minimum-1234");
    expect(verifyOwnerSessionCookieValue(cookie, "test-secret-32-bytes-minimum-1234")).toBe(true);
    expect(verifyOwnerSessionCookieValue(cookie + "x", "test-secret-32-bytes-minimum-1234")).toBe(false);
  });
  ```

- [ ] **Step 3: Run tests to verify they fail**
  Run: `pnpm test tests/lib/crypto.test.ts tests/lib/auth.test.ts`
  Expected: FAIL (modules not found).

- [ ] **Step 4: Implement `src/lib/env.ts`, `src/lib/crypto.ts`, and `src/lib/auth.ts`**
  Use Node `node:crypto` (`createCipheriv("aes-256-gcm")`, `createHmac("sha256")`, `timingSafeEqual`, `randomBytes`). Encode AES-GCM payload as `v1:<iv_b64>:<tag_b64>:<ct_b64>`. In `env.ts`, default `DEMO_MODE` to `true` when `DATABASE_URL` is unset and `DEMO_MODE !== "false"`.

- [ ] **Step 5: Run tests to verify they pass**
  Run: `pnpm test tests/lib/crypto.test.ts tests/lib/auth.test.ts`
  Expected: PASS.

- [ ] **Step 6: Commit**
  `git add . && git commit -m "chore: scaffold Next.js app with env, token crypto, and auth helpers"`

---

### Task 2: Neon Postgres Schema (Drizzle) & Unified Store (Postgres + Local Demo Fallback)

**Files:**
- Create: `src/db/schema.ts`, `src/db/index.ts`, `drizzle.config.ts`
- Create: `src/lib/store/types.ts`, `src/lib/store/postgres.ts`, `src/lib/store/local-demo.ts`, `src/lib/store/index.ts`
- Test: `tests/lib/store.test.ts`

**Interfaces:**
- Consumes: `src/lib/env.ts`, `src/lib/crypto.ts`, `src/lib/auth.ts` (`ApiScope`)
- Produces:
  - `src/lib/store/types.ts`: `Platform = "youtube" | "instagram" | "facebook" | "tiktok"`, `PostStatus`, `TargetStatus`, `PlatformAccountRecord`, `MediaAssetRecord`, `PostRecord`, `PostTargetRecord`, `ApiKeyRecord`, `YanuStore` interface:
    - `listPlatformAccounts()`, `getPlatformAccount(platform)`, `upsertPlatformAccount(input)`, `deletePlatformAccount(platform)`
    - `createMediaAsset(input)`, `getMediaAsset(id)`
    - `createPostWithTargets(postInput, targetInputs)`, `getPostWithTargets(id)`, `listPostsWithTargets(limit?)`, `updatePostStatus(id, status)`, `updatePostTarget(targetId, patch)`
    - `createApiKey(input)`, `listApiKeys()`, `findActiveApiKeyByRaw(raw)`, `touchApiKey(id)`, `revokeApiKey(id)`
  - `src/lib/store/index.ts`: `getStore(): YanuStore`

- [ ] **Step 1: Write failing tests for `YanuStore` (local demo store)**
  Create `tests/lib/store.test.ts` exercising a temporary JSON file path:
  - `upserts platform account with encrypted tokens and retrieves decrypted tokens via helper`
  - `creates media asset, post with targets, updates target status, and lists posts newest-first`
  - `creates API key, authenticates active key, and rejects revoked key`

- [ ] **Step 2: Run test to verify it fails**
  Run: `pnpm test tests/lib/store.test.ts`
  Expected: FAIL.

- [ ] **Step 3: Implement Drizzle schema (`src/db/schema.ts`, `src/db/index.ts`, `drizzle.config.ts`) and both store implementations**
  Define exact 5 tables from spec (`platform_accounts`, `media_assets`, `posts`, `post_targets`, `api_keys`) with unique index on `(platform, account_external_id)`. Implement `PostgresStore` (Drizzle + `@neondatabase/serverless`) and `LocalDemoStore` (atomic JSON persistence under `.yanu-demo/store.json`, seeded with realistic YouTube/Instagram/Facebook/TikTok demo accounts and 2 sample Reels so the UI looks alive immediately in demo mode).

- [ ] **Step 4: Run test to verify it passes**
  Run: `pnpm test tests/lib/store.test.ts`
  Expected: PASS.

- [ ] **Step 5: Commit**
  `git add src/db drizzle.config.ts src/lib/store tests/lib/store.test.ts && git commit -m "feat: add Neon Drizzle schema and unified Postgres/demo store"`

---

### Task 3: Hashtag Normalization & Per-Platform Formatter

**Files:**
- Create: `src/lib/platforms/formatter.ts`
- Test: `tests/lib/formatter.test.ts`

**Interfaces:**
- Consumes: `src/lib/store/types.ts` (`Platform`)
- Produces:
  - `src/lib/platforms/formatter.ts`:
    - `PlatformOverride = { title?: string; description?: string; hashtags?: string[]; appendShortsTag?: boolean; privacy?: "public" | "unlisted" | "private" }`
    - `FormattedPlatformPost = { platform: Platform; title?: string; caption: string; hashtags: string[]; charCount: number; maxChars: number; warnings: string[] }`
    - `normalizeHashtags(input: string[]): string[]`
    - `extractInlineHashtags(text: string): string[]`
    - `formatPostForPlatform(platform: Platform, input: { title?: string; description: string; hashtags: string[]; overrides?: Partial<Record<Platform, PlatformOverride>> }): FormattedPlatformPost`
    - `formatAllPlatforms(platforms: Platform[], input: ...): Record<Platform, FormattedPlatformPost>`

- [ ] **Step 1: Write failing tests for hashtag normalization & platform formatting**
  Create `tests/lib/formatter.test.ts`:
  - `deduplicates inline hashtags and chip hashtags without double ##`
  - `derives YouTube title from first line, truncates at 100 chars, appends #Shorts by default, and notes first 3 hashtags`
  - `warns when Instagram hashtags exceed 30 without throwing`
  - `enforces 2200-char limit warnings on TikTok and Instagram and respects per-platform overrides`

- [ ] **Step 2: Run test to verify it fails**
  Run: `pnpm test tests/lib/formatter.test.ts`
  Expected: FAIL.

- [ ] **Step 3: Implement `src/lib/platforms/formatter.ts`**
  Implement exact spec rules cleanly with zero side effects.

- [ ] **Step 4: Run test to verify it passes**
  Run: `pnpm test tests/lib/formatter.test.ts`
  Expected: PASS.

- [ ] **Step 5: Commit**
  `git add src/lib/platforms/formatter.ts tests/lib/formatter.test.ts && git commit -m "feat: add hashtag normalization and per-platform Reels formatter"`

---

### Task 4: Platform Adapters (YouTube, Facebook, Instagram, TikTok, Demo) & OAuth Routes

**Files:**
- Create: `src/lib/platforms/types.ts`, `src/lib/platforms/youtube.ts`, `src/lib/platforms/facebook.ts`, `src/lib/platforms/instagram.ts`, `src/lib/platforms/tiktok.ts`, `src/lib/platforms/demo.ts`, `src/lib/platforms/index.ts`
- Create: `src/app/api/oauth/[platform]/start/route.ts`, `src/app/api/oauth/[platform]/callback/route.ts`
- Test: `tests/lib/platforms.test.ts`

**Interfaces:**
- Consumes: `src/lib/store/types.ts`, `src/lib/platforms/formatter.ts`, `src/lib/crypto.ts`, `src/lib/env.ts`
- Produces:
  - `src/lib/platforms/types.ts`: `PlatformAdapter` interface (`platform`, `isConfigured()`, `capabilities`, `getAuthUrl(state, codeChallenge?)`, `exchangeCode(code, codeVerifier?)`, `refreshToken(refreshToken)`, `publishReel(account, media, formatted)`, `checkPublishStatus?(account, remoteContainerId)`, `listRecentPosts(account, limit)`, `listComments(account, remotePostId)`, `postComment(account, remotePostId, text, parentCommentId?)`)
  - `src/lib/platforms/index.ts`: `getPlatformAdapter(platform: Platform): PlatformAdapter`, `getPlatformCapabilities(platform: Platform)`

- [ ] **Step 1: Write failing tests for platform adapters**
  Create `tests/lib/platforms.test.ts` using mocked global `fetch`:
  - `YouTube adapter initiates resumable upload from S3 stream and posts commentThread`
  - `Instagram adapter creates REELS container from publicUrl, reports processing while IN_PROGRESS, and publishes on FINISHED`
  - `Facebook adapter initializes Reels upload session and posts video comment`
  - `TikTok adapter routes unaudited upload to inbox_draft and returns UNSUPPORTED_BY_PLATFORM with external URL on postComment`
  - `Demo adapter simulates full publish, status check, recent posts, and commenting`

- [ ] **Step 2: Run test to verify it fails**
  Run: `pnpm test tests/lib/platforms.test.ts`
  Expected: FAIL.

- [ ] **Step 3: Implement all five adapters, adapter registry, and OAuth start/callback routes**
  - OAuth start route generates CSRF `state` + PKCE `code_verifier`/`code_challenge`, stores in HTTP-only cookie (`yanu_oauth_state`), and redirects to provider authorize URL.
  - OAuth callback route verifies state cookie, exchanges code, fetches profile (for Meta: discovers Facebook Page + linked Instagram Business Account), encrypts tokens via `encryptToken`, upserts via `getStore().upsertPlatformAccount(...)`, and redirects to `/connections`.

- [ ] **Step 4: Run test to verify it passes**
  Run: `pnpm test tests/lib/platforms.test.ts`
  Expected: PASS.

- [ ] **Step 5: Commit**
  `git add src/lib/platforms src/app/api/oauth tests/lib/platforms.test.ts && git commit -m "feat: add YouTube, Instagram, Facebook, TikTok, and demo adapters with OAuth routes"`

---

### Task 5: S3 Presigned Media Staging & Async Publish / Comment Orchestration Services

**Files:**
- Create: `src/lib/media/s3.ts`
- Create: `src/lib/services/publish.ts`, `src/lib/services/comments.ts`
- Test: `tests/lib/publish-service.test.ts`, `tests/lib/comments-service.test.ts`

**Interfaces:**
- Consumes: `src/lib/store`, `src/lib/platforms`, `src/lib/platforms/formatter.ts`, `src/lib/env.ts`
- Produces:
  - `src/lib/media/s3.ts`: `createPresignedUpload(input: { filename: string; mimeType: string; sizeBytes: number })`, `registerExternalMediaUrl(url: string, meta?: ...)`
  - `src/lib/services/publish.ts`: `createAndStartPublish(input, opts?)`, `executePostTargets(postId)`, `pollAndAdvancePostStatus(postId)`, `retryPostTarget(postId, platform)`
  - `src/lib/services/comments.ts`: `listUnifiedPosts(includeRemote?: boolean)`, `listCommentsForTarget(query: { postId?: string; platform?: Platform; remotePostId?: string })`, `postCommentForTarget(input: { postId?: string; platforms?: Platform[]; platform?: Platform; remotePostId?: string; text: string; parentCommentId?: string })`

- [ ] **Step 1: Write failing tests for publish & comment services**
  Create `tests/lib/publish-service.test.ts` and `tests/lib/comments-service.test.ts`:
  - `marks post partial_failure when one platform fails while others publish`
  - `pollAndAdvancePostStatus idempotently advances Instagram processing container to published and updates post status`
  - `postCommentForTarget works for both YanuDashboard postId and ephemeral (platform, remotePostId)`
  - `postCommentForTarget returns structured unsupported error for TikTok while succeeding on YouTube/Instagram`

- [ ] **Step 2: Run tests to verify they fail**
  Run: `pnpm test tests/lib/publish-service.test.ts tests/lib/comments-service.test.ts`
  Expected: FAIL.

- [ ] **Step 3: Implement `src/lib/media/s3.ts`, `src/lib/services/publish.ts`, and `src/lib/services/comments.ts`**
  Handle automatic token refresh if `tokenExpiresAt` is within 5 minutes before adapter calls. Ensure `pollAndAdvancePostStatus` calls `adapter.checkPublishStatus` for any target in `processing` state and recalculates aggregate `posts.status`.

- [ ] **Step 4: Run tests to verify they pass**
  Run: `pnpm test tests/lib/publish-service.test.ts tests/lib/comments-service.test.ts`
  Expected: PASS.

- [ ] **Step 5: Commit**
  `git add src/lib/media src/lib/services tests/lib/publish-service.test.ts tests/lib/comments-service.test.ts && git commit -m "feat: add presigned S3 staging, async publish orchestration, and unified comment service"`

---

### Task 6: REST API (`/api/v1/*`), Auth/Key Routes, Built-in MCP Server (`/api/mcp`) & Stdio Bridge

**Files:**
- Create: `src/lib/api-guard.ts`
- Create: `src/app/api/auth/{login,logout,session}/route.ts`
- Create: `src/app/api/keys/{route,[id]/route}.ts`
- Create: `src/app/api/v1/{platforms,media/presign,media/complete,posts,posts/preview,posts/[id],posts/[id]/retry,comments}/route.ts`
- Create: `src/lib/mcp/server.ts`, `src/app/api/mcp/route.ts`, `scripts/mcp-bridge.mjs`
- Test: `tests/api/mcp-and-rest.test.ts`

**Interfaces:**
- Consumes: `src/lib/auth.ts`, `src/lib/store`, `src/lib/media/s3.ts`, `src/lib/services/{publish,comments}.ts`, `src/lib/platforms`
- Produces:
  - `src/lib/api-guard.ts`: `authorizeRequest(req: Request, requiredScope?: ApiScope): Promise<{ ok: true; actor: "owner" | "api_key"; scopes: ApiScope[] } | { ok: false; status: 401 | 403; error: string }>`
  - `src/lib/mcp/server.ts`: `createYanuMcpServer(scopes: ApiScope[])` registering `list_connected_platforms`, `preview_reel`, `publish_reel`, `get_post_status`, `list_posts`, `list_comments`, `post_comment`
  - `scripts/mcp-bridge.mjs`: standalone stdio MCP bridge forwarding to `YANU_API_URL/api/mcp` with `YANU_API_KEY`

- [ ] **Step 1: Write failing tests for REST v1 auth/scopes & MCP tool execution**
  Create `tests/api/mcp-and-rest.test.ts`:
  - `rejects unauthenticated requests with 401`
  - `rejects API key missing posts:write scope with 403 on POST /api/v1/posts and MCP publish_reel`
  - `executes preview_reel -> publish_reel -> get_post_status -> post_comment in demo mode`

- [ ] **Step 2: Run test to verify it fails**
  Run: `pnpm test tests/api/mcp-and-rest.test.ts`
  Expected: FAIL.

- [ ] **Step 3: Implement `api-guard.ts`, auth/keys routes, all `/api/v1/*` routes (using Next.js `after()` on `POST /api/v1/posts`), `/api/mcp/route.ts`, `src/lib/mcp/server.ts`, and `scripts/mcp-bridge.mjs`**

- [ ] **Step 4: Run test to verify it passes**
  Run: `pnpm test tests/api/mcp-and-rest.test.ts`
  Expected: PASS.

- [ ] **Step 5: Commit**
  `git add src/lib/api-guard.ts src/lib/mcp src/app/api scripts/mcp-bridge.mjs tests/api/mcp-and-rest.test.ts && git commit -m "feat: add REST v1 API, scoped API keys, Streamable HTTP MCP server, and stdio bridge"`

---

### Task 7: `/unslop` Studio Shell, Login Gate & Compose Workspace with 4-Up 9:16 Previews

**Files:**
- Create: `src/app/layout.tsx`, `src/app/globals.css`, `src/middleware.ts`
- Create: `src/app/login/page.tsx`
- Create: `src/components/shell/studio-shell.tsx`
- Create: `src/components/compose/reel-composer.tsx`, `src/components/compose/platform-preview-strip.tsx`
- Create: `src/app/page.tsx`
- Test: `tests/ui/composer-logic.test.ts`

**Interfaces:**
- Consumes: `/api/auth/*`, `/api/v1/platforms`, `/api/v1/media/presign`, `/api/v1/media/complete`, `/api/v1/posts`, `/api/v1/posts/:id`, `/api/v1/posts/:id/retry`, `src/lib/platforms/formatter.ts`

- [ ] **Step 1: Write failing unit tests for client composer state helpers (hashtag chip parsing, platform selection defaults with FB/IG/YT primary and TikTok optional, safe-zone state)**
  Create `tests/ui/composer-logic.test.ts`.

- [ ] **Step 2: Run test to verify it fails**
  Run: `pnpm test tests/ui/composer-logic.test.ts`
  Expected: FAIL.

- [ ] **Step 3: Implement `/unslop` design system (`globals.css`, `layout.tsx`), middleware auth redirect, Login page, StudioShell (240px dark graphite sidebar), ReelComposer, and 4-up 9:16 PlatformPreviewStrip**
  Follow every `/unslop` rule from the spec: `#0f0f10` sidebar, `#141415` page, `#19191b` card, `#232325` inputs, `#e57c3a` accent, `#ededed` primary button with `#141415` text, `Geist` + `Geist Mono`, 4px grid, sentence case, `lucide-react` 16px stroke 1.5, zero emojis/glows/gradients, realistic 9:16 video preview cards with toggleable safe-zone guides and live Per-Platform Publish & Status Rail.

- [ ] **Step 4: Run tests and production build check**
  Run: `pnpm test tests/ui/composer-logic.test.ts && pnpm build`
  Expected: PASS and clean build.

- [ ] **Step 5: Commit**
  `git add src/app src/components tests/ui/composer-logic.test.ts src/middleware.ts && git commit -m "feat: add unslop studio shell, login gate, and Reels composer with 9:16 platform previews"`

---

### Task 8: Posts & Comments View, Connections View, AI Connectors View & End-to-End Verification

**Files:**
- Create: `src/components/posts/posts-workspace.tsx`, `src/app/posts/page.tsx`
- Create: `src/components/connections/connections-panel.tsx`, `src/app/connections/page.tsx`
- Create: `src/components/connectors/ai-connectors-panel.tsx`, `src/app/connectors/page.tsx`
- Create: `README.md`

**Interfaces:**
- Consumes: `/api/v1/posts`, `/api/v1/comments`, `/api/v1/platforms`, `/api/oauth/[platform]/start`, `/api/keys`, `/api/keys/[id]`

- [ ] **Step 1: Implement Posts & Comments workspace (`posts-workspace.tsx`, `src/app/posts/page.tsx`)**
  Unified list of YanuDashboard posts + toggleable live-fetched platform posts, per-platform status badges with direct links, expandable per-platform comment thread reader, and inline comment/reply composer (showing honest unsupported notice + external link for TikTok).

- [ ] **Step 2: Implement Connections panel (`connections-panel.tsx`, `src/app/connections/page.tsx`)**
  Four quiet platform cards (YouTube Shorts, Instagram Reels, Facebook Reels, and TikTok marked `Optional · Inbox draft`) with OAuth Connect/Reconnect/Disconnect, handle, token expiry timestamp, and setup checklist.

- [ ] **Step 3: Implement AI Connectors panel (`ai-connectors-panel.tsx`, `src/app/connectors/page.tsx`)**
  Scoped API key creation (raw key revealed once with copy button) and revocation, ready-to-paste MCP configuration snippets for Claude Desktop / Claude Code and Antigravity (Streamable HTTP + stdio bridge), REST quick reference, and recent AI-triggered post log.

- [ ] **Step 4: Write `README.md` with Vercel + Neon + S3 + OAuth + Claude/Antigravity MCP setup**

- [ ] **Step 5: Run full test suite, linter, and production build**
  Run: `pnpm test && pnpm lint && pnpm build`
  Expected: All tests pass, zero lint errors, clean Next.js production build.

- [ ] **Step 6: Commit**
  `git add src/app src/components README.md && git commit -m "feat: add posts/comments, OAuth connections, and AI harness connectors views"`
