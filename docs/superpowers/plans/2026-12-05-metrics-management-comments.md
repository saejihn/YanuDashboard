# Metrics, Video Management, Comment Fixes & First Comment Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix cross-platform comment mix-ups, auto-post a first comment on publish, track every video (dashboard and external) for removal and metrics, allow edit/delete, and add a Layout-A Metrics page with lifetime + daily-trend numbers and platform icons/colours.

**Architecture:** Extend the existing layers in place: `PlatformAdapter` gains status/metrics/edit/delete methods (real + demo), `YanuStore` gains tracked-video, metric and first-comment persistence (Postgres + LocalDemoStore), and new services (`sync.ts`, `manage.ts`, `metrics.ts`) are called from routes, MCP tools and the existing cron route. UI reuses the posts workspace and adds `/metrics`.

**Tech Stack:** Next.js 15 App Router, TypeScript, Drizzle + Neon Postgres, Vitest, lucide-react, zod.

**Spec:** `docs/superpowers/specs/2026-12-05-metrics-management-comments-design.md`

## Global Constraints

- TikTok targets are skipped by every new feature (no status checks, metrics, first comments, edit/delete).
- A "day" is a calendar day in `Asia/Manila`; snapshots kept 90 days.
- Lists cap at the 50 most recent videos per platform.
- Never call a number "trending"/"popularity" unless it is what the platform measures; missing metrics render as "—", never 0.
- Only an explicit platform "not found" marks a video removed; network/5xx/429/auth errors never do. Facebook code 100 counts as "not found" only if the same Page token can still read the Page.
- Removed videos are kept and tagged; erased only via "Clear removed".
- YouTube quota: `videos.list` batches up to 50 ids per call; no per-video YouTube search calls.
- Every new adapter method has a demo implementation; `DEMO_MODE` keeps working.
- No new runtime dependency (icons from `lucide-react`: `Youtube`, `Facebook`, `Instagram` exist in the installed version).
- New Meta permissions: `read_insights` (Facebook), `instagram_manage_insights` (Instagram). New Google scope: `https://www.googleapis.com/auth/yt-analytics.readonly`.
- Brand colours: YouTube `#FF0000`, Facebook `#1877F2`, Instagram `#E1306C`.
- Commits: no Co-Authored-By trailer (repo owner preference).
- Don't run `pnpm build` while a `next dev` server is running (shared `.next`); use `pnpm lint` (tsc) + `pnpm test`.

## Review Focus

1. Cron run and a browser poll advancing the same post at the same moment must post the first comment once, not twice. → Task 4 test `first comment is posted once under concurrent advancement`.
2. A 500/429/expired-token response during a removal check must leave the video live. → Task 5 test `transient errors never mark removed`.
3. Before the owner reconnects with the new insight permissions, metrics calls get 403/permission errors; the page must show the metrics it has and "—" for the rest, not zeros or a crash. → Task 7 test `missing insight permission yields undefined metrics`.
4. A video removed on the platform (or deleted via the dashboard) must reject edit, delete and comment with a clear error instead of calling the platform. → Task 6 test `actions on removed targets are rejected`.
5. The Manila-day boundary: 16:30 UTC is the next Manila day, so two cron runs either side of local midnight write two snapshot days, and two runs on the same Manila day overwrite one. → Task 7 test `snapshots are keyed by Manila day`.

---

### Task 1: Platform identity + comments mix-up fix

**Files:**
- Create: `src/components/ui/platform-badge.tsx`
- Modify: `src/lib/ui/composer-helpers.ts` (add helpers)
- Modify: `src/components/posts/posts-workspace.tsx` (filter, stale guard, badges)
- Modify: `src/components/compose/platform-preview-strip.tsx`, `src/components/compose/reel-composer.tsx`, `src/components/connections/connections-panel.tsx` (swap plain labels for badge where a platform is named)
- Test: `tests/ui/composer-logic.test.ts`

**Interfaces:**
- Produces: `PLATFORM_IDENTITY: Record<Platform, { label: string; color: string; Icon: LucideIcon }>` (tiktok uses `Music2`, colour `#25F4EE`) and `<PlatformBadge platform={Platform} size?: "sm"|"md" showLabel?: boolean />` from `platform-badge.tsx`.
- Produces: `filterCommentsByPlatform<T extends { platform: Platform }>(comments: T[], filter: Platform | "all"): T[]` and `commentPlatformFilters(platforms: Platform[]): Array<Platform | "all">` (returns `["all", ...platforms without tiktok]`) in `composer-helpers.ts`.

- [ ] **Step 1: Write failing tests** in `tests/ui/composer-logic.test.ts`:
  - `filterCommentsByPlatform` with `"all"` returns input unchanged; with `"youtube"` returns only youtube items, order preserved.
  - `commentPlatformFilters(["youtube","facebook","tiktok"])` → `["all","youtube","facebook"]`.
- [ ] **Step 2: Run** `pnpm vitest run tests/ui/composer-logic.test.ts` → FAIL (not exported).
- [ ] **Step 3: Implement the two helpers and `platform-badge.tsx`.**
- [ ] **Step 4: Posts workspace:** add a filter chip row (from `commentPlatformFilters(post platforms)`) above the comment list, reset to `"all"` on selection change; render each comment's platform with `PlatformBadge`; add a stale-response guard in `loadComments` (a `useRef` request counter; ignore results whose id isn't the latest). Replace `PLATFORM_LABELS` text in target chips/composer toggles with `PlatformBadge`.
- [ ] **Step 5: Apply `PlatformBadge`** in compose platform toggles/preview strip and connections card headers (visual swap only).
- [ ] **Step 6: Run** `pnpm lint && pnpm test` → all pass.
- [ ] **Step 7: Commit** `git commit -m "fix: per-platform comment filter, stale comment guard, platform badges"`

### Task 2: Schema + store foundation

**Files:**
- Modify: `src/db/schema.ts`, `src/lib/store/types.ts`, `src/lib/store/postgres.ts`, `src/lib/store/local-demo.ts`
- Test: `tests/lib/store.test.ts`

**Interfaces (Produces):**
- `TargetStatus` adds `"removed"`; `PostStatus` adds `"removed"`.
- `PostRecord.firstComment: string` (default `""`); `CreatePostInput.firstComment?: string`.
- `PostTargetRecord` adds `removedAt: Date | null`, `checkedAt: Date | null`, `firstCommentStatus: FirstCommentStatus`, `firstCommentId: string | null`, `firstCommentError: string | null`; `UpdatePostTargetPatch` accepts all of them.
- `type FirstCommentStatus = "none" | "pending" | "posting" | "posted" | "failed"` (`"pending"` when the post has a first comment, else `"none"`, set at creation).
- `interface TrackedVideoRecord { id: string; platform: Platform; remotePostId: string; title: string; caption: string; remoteUrl: string; thumbnailUrl: string | null; publishedAt: Date; status: "live" | "removed"; removedAt: Date | null; checkedAt: Date | null; }` and `TrackedVideoInput` (same minus id/status/removedAt/checkedAt). Unique `(platform, remote_post_id)`.
- `interface MetricValues { views?: number; likes?: number; comments?: number; shares?: number; saves?: number; reach?: number }` (undefined = not available).
- `interface MetricRow extends MetricValues { platform: Platform; subject: string; fetchedAt: Date }` — `subject` is a remote post id or the literal `"account"`. Latest table PK `(platform, subject)`.
- `interface MetricSnapshotRow extends MetricValues { platform: Platform; subject: string; day: string /* YYYY-MM-DD Manila */ }` PK `(platform, subject, day)`.
- New `YanuStore` methods:
  - `claimFirstComment(targetId: string): Promise<boolean>` — conditional update `pending|failed → posting`; true only for the caller that changed it.
  - `updatePost(id: string, patch: { title?: string; description?: string }): Promise<void>`
  - `upsertTrackedVideos(videos: TrackedVideoInput[]): Promise<void>` (updates title/caption/thumbnail/url, never resurrects `removed`)
  - `listTrackedVideos(opts?: { platform?: Platform; includeRemoved?: boolean }): Promise<TrackedVideoRecord[]>` (newest first, ≤50 per platform)
  - `updateTrackedVideo(platform: Platform, remotePostId: string, patch: { status?: "live"|"removed"; removedAt?: Date | null; checkedAt?: Date | null }): Promise<void>`
  - `clearRemoved(): Promise<{ posts: number; trackedVideos: number }>` — deletes posts whose non-tiktok targets are all removed, and removed tracked videos.
  - `upsertLatestMetrics(rows: MetricRow[]): Promise<void>`, `listLatestMetrics(): Promise<MetricRow[]>`
  - `upsertMetricSnapshots(rows: MetricSnapshotRow[]): Promise<void>`, `listMetricSnapshots(sinceDay: string): Promise<MetricSnapshotRow[]>`, `pruneMetricSnapshots(beforeDay: string): Promise<number>`

- [ ] **Step 1: Write failing tests** against `LocalDemoStore` in `tests/lib/store.test.ts`:
  - `claimFirstComment` returns true once then false for the same target; returns true again after status set to `failed`.
  - `upsertTrackedVideos` twice with the same `(platform, remotePostId)` keeps one row and updates title; a row marked removed stays removed after re-upsert.
  - `upsertMetricSnapshots` twice for the same `(platform, subject, day)` keeps one row with the second values; `pruneMetricSnapshots("2026-12-01")` deletes only earlier days.
  - `clearRemoved` deletes a post whose youtube+facebook targets are removed (tiktok target ignored) and keeps a post with one live target.
- [ ] **Step 2: Run** `pnpm vitest run tests/lib/store.test.ts` → FAIL.
- [ ] **Step 3: Implement** schema tables `tracked_videos`, `metric_latest`, `metric_snapshots` (metric columns nullable integers), new columns on `posts`/`post_targets`, and the store methods in both stores. `claimFirstComment` in Postgres is a single `UPDATE … WHERE id = $1 AND first_comment_status IN ('pending','failed') RETURNING id`.
- [ ] **Step 4: Run** `pnpm lint && pnpm test` → pass.
- [ ] **Step 5: Commit** `git commit -m "feat: store support for tracked videos, metrics, first comments, removed status"`

### Task 3: Adapter extensions (types, demo, YouTube, Facebook, Instagram)

**Files:**
- Modify: `src/lib/platforms/types.ts`, `demo.ts`, `youtube.ts`, `facebook.ts`, `instagram.ts`, `tiktok.ts` (stubs only)
- Test: `tests/lib/platforms.test.ts`

**Interfaces (Produces, optional on `PlatformAdapter`; TikTok omits them):**
- `getVideoStatus?(account, remotePostId: string): Promise<"live" | "missing" | "unknown">`
- `getVideoMetrics?(account, remotePostIds: string[]): Promise<Record<string, MetricValues>>`
- `getAccountMetrics?(account): Promise<{ lifetime: MetricValues; last28?: MetricValues; prev28?: MetricValues }>`
- `updateVideo?(account, remotePostId: string, patch: { title?: string; description?: string; tags?: string[]; privacy?: "public"|"unlisted"|"private" }): Promise<ManageResult>`
- `deleteVideo?(account, remotePostId: string): Promise<ManageResult>`
- `type ManageResult = { ok: true } | { ok: false; unsupported?: boolean; error: string }`
- `capabilities` gains `canEditTitle: boolean; canEditDescription: boolean; canDelete: boolean` (YouTube t/t/t, Facebook f/t/t, Instagram f/f/t-or-f per Step 5, TikTok f/f/f).
- `listRecentPosts(account, limit)` must honour `limit` up to 50.

Per-platform specifics (decisions):
- **YouTube:** status = `videos.list?part=id&id=` → empty items ⇒ `missing`. Metrics = `videos.list?part=statistics&id=<≤50 ids>` per batch (views=viewCount, likes=likeCount, comments=commentCount). Account lifetime = `channels.list?part=statistics&mine=true` (views=viewCount); last28/prev28 = YouTube Analytics `reports?ids=channel==MINE&metrics=views,likes,comments` with Manila-day ranges. `updateVideo` fetches the current snippet first and sends it back with changes (category kept). Add scope `yt-analytics.readonly` to `YOUTUBE_SCOPES`.
- **Facebook:** status via `GET /{video-id}?fields=id` → error code 100 ⇒ check `GET /{page-id}?fields=id` with the same token: ok ⇒ `missing`, fails ⇒ `unknown`. Metrics via video fields/insights (views, reactions→likes, comments); account via Page insights. Edit = `POST /{video-id}` `description`. Delete = `DELETE /{video-id}`. Add `read_insights` to `FB_SCOPES`.
- **Instagram:** status via `GET /{media-id}?fields=id` → code 100/“does not exist” ⇒ `missing`. Metrics: `like_count`, `comments_count` from fields; views/reach/shares/saves from `/{media-id}/insights`. Account via `/{ig-user-id}/insights`. Edit unsupported (`{ ok:false, unsupported:true, error:"Captions can only be changed in the Instagram app" }`). Delete: confirm Meta's Dec-2025 IG media delete endpoint against current docs; if not usable, return unsupported with "Delete it in the Instagram app". Add `instagram_manage_insights` to `META_IG_SCOPES`.
- Any insight call returning a permission error (code 10/200/190 or HTTP 403) leaves those fields undefined (no throw).
- Use `describeApiError` for error strings.

- [ ] **Step 1: Write failing tests** (fetch mocked like existing tests):
  - YouTube `getVideoMetrics` with 60 ids makes exactly 2 `videos.list` calls and maps statistics strings to numbers.
  - YouTube `getVideoStatus`: empty items ⇒ `missing`; HTTP 500 ⇒ `unknown`; HTTP 401 ⇒ `unknown`.
  - Facebook `getVideoStatus`: video code 100 + page readable ⇒ `missing`; video code 100 + page unreadable ⇒ `unknown`.
  - Instagram `getVideoMetrics` when `/insights` returns 403 ⇒ `{ likes, comments }` defined, `views` undefined.
  - Instagram `updateVideo` ⇒ `{ ok:false, unsupported:true }` with no fetch call.
  - Demo adapter implements all new methods with deterministic values.
- [ ] **Step 2: Run** `pnpm vitest run tests/lib/platforms.test.ts` → FAIL.
- [ ] **Step 3: Implement** types, demo, then YouTube, Facebook, Instagram per the decisions above.
- [ ] **Step 4: Run** `pnpm lint && pnpm test` → pass.
- [ ] **Step 5: Commit** `git commit -m "feat: adapter status, metrics, edit and delete methods"`

### Task 4: First comment on publish

**Files:**
- Modify: `src/lib/services/publish.ts`, `src/app/api/v1/posts/route.ts`, `src/lib/mcp/server.ts`, `src/components/compose/reel-composer.tsx`, `src/components/posts/posts-workspace.tsx`
- Create: `src/app/api/v1/posts/[id]/first-comment/route.ts`
- Test: `tests/lib/publish-service.test.ts`

**Interfaces:**
- Consumes: `claimFirstComment`, `FirstCommentStatus` (Task 2); `adapter.postComment` (existing).
- Produces: `CreatePublishInput.firstComment?: string` (trimmed, max 2200 chars, empty ⇒ none); `postPendingFirstComments(postId: string, opts?: ExecutionOptions): Promise<void>` (exported, called at the end of `executePostTargets` and `pollAndAdvancePostStatus`); `retryFirstComment(postId: string, platform: Platform): Promise<PostWithDetails | null>` (sets `failed → pending`, then `postPendingFirstComments`).
- REST: `POST /api/v1/posts` body `firstComment?: string`; `POST /api/v1/posts/:id/first-comment` body `{ platform }` → retry (scope `posts:write`). MCP `publish_reel` input `first_comment?: string`.

- [ ] **Step 1: Write failing tests:**
  - Publish with `firstComment` to youtube+facebook (demo) ⇒ each target `firstCommentStatus === "posted"` with `firstCommentId`; `postComment` called once per platform.
  - Instagram target: comment not posted while `processing`; posted after `pollAndAdvancePostStatus` publishes it.
  - `first comment is posted once under concurrent advancement`: `Promise.all([pollAndAdvancePostStatus(id), advanceProcessingPosts()])` ⇒ instagram `postComment` called once.
  - `postComment` returning an error ⇒ target `firstCommentStatus === "failed"`, error stored, post status still `published`; `retryFirstComment` then posts it.
  - No `firstComment` ⇒ statuses `"none"`, `postComment` never called.
- [ ] **Step 2: Run** `pnpm vitest run tests/lib/publish-service.test.ts` → FAIL.
- [ ] **Step 3: Implement** service changes, route/MCP fields and retry route.
- [ ] **Step 4: UI:** "First comment" textarea in Compose (below description, optional, 2200 limit counter); in the post detail, per target: comment state (posted/failed + Retry) and a "Pin on <platform>" link to `remoteUrl` for published targets.
- [ ] **Step 5: Run** `pnpm lint && pnpm test` → pass.
- [ ] **Step 6: Commit** `git commit -m "feat: first comment posted on every platform after publish"`

### Task 5: External video tracking + removed-video sync

**Files:**
- Create: `src/lib/services/sync.ts`
- Modify: `src/lib/services/comments.ts` (`listUnifiedPosts`), `src/app/api/cron/publish-scheduled/route.ts`, `src/app/api/v1/posts/route.ts` (GET), `src/components/posts/posts-workspace.tsx`
- Create: `src/app/api/v1/posts/clear-removed/route.ts`
- Test: `tests/lib/sync-service.test.ts`

**Interfaces:**
- Consumes: Task 2 tracked-video methods, Task 3 `getVideoStatus`, `listRecentPosts(account, 50)`.
- Produces:
  - `discoverExternalVideos(): Promise<number>` — per connected non-tiktok account, `listRecentPosts(…, 50)`, drop ids already on a dashboard target, `upsertTrackedVideos`.
  - `syncRemovedVideos(opts?: { maxChecks?: number; minAgeMinutes?: number; now?: Date }): Promise<{ checked: number; removed: Array<{ platform: Platform; remotePostId: string }> }>` — checks published dashboard targets and live tracked videos whose `checkedAt` is older than `minAgeMinutes` (default 10), oldest first, at most `maxChecks` (default 40); `missing` ⇒ removed + `removedAt`; post status ⇒ `removed` when all its non-tiktok targets are removed; `unknown` ⇒ only `checkedAt` updated.
  - `listUnifiedPosts` returns `{ posts, remotePosts }` where `remotePosts` now come from `listTrackedVideos({ includeRemoved: true })` mapped to `RemotePost & { status: "live"|"removed"; removedAt: string | null }`; it calls `discoverExternalVideos()` when the newest tracked video for any platform is older than 15 minutes (or none exist).
  - `GET /api/v1/posts` runs `syncRemovedVideos({ maxChecks: 20 })` before listing. `POST /api/v1/posts/clear-removed` → `store.clearRemoved()`.
  - Cron route calls `discoverExternalVideos()` then `syncRemovedVideos()` after its existing work and adds counts to its JSON.

- [ ] **Step 1: Write failing tests** in `tests/lib/sync-service.test.ts` (demo store + stub adapters via the same `setStoreForTesting` pattern; stub adapter lookup with `vi.mock("@/lib/platforms", …)` or an injectable adapter getter param):
  - `missing` on all of a post's targets ⇒ targets `removed` with `removedAt`, post `removed`.
  - `transient errors never mark removed`: `unknown` ⇒ status unchanged, `checkedAt` set.
  - A target checked 2 minutes ago is skipped with default `minAgeMinutes`.
  - `discoverExternalVideos` does not store a video already on a dashboard target and stores the others.
- [ ] **Step 2: Run** `pnpm vitest run tests/lib/sync-service.test.ts` → FAIL.
- [ ] **Step 3: Implement** `sync.ts`, `listUnifiedPosts` change, routes, cron calls.
- [ ] **Step 4: UI:** red "Removed on <platform>" tag (with date) on removed targets/videos; a "Clear removed" button (confirm dialog) in the posts list header; external videos list shows up to 50 per platform with "Show more" in pages of 10.
- [ ] **Step 5: Run** `pnpm lint && pnpm test` → pass.
- [ ] **Step 6: Commit** `git commit -m "feat: track external videos and sync videos deleted on platforms"`

### Task 6: Edit and delete

**Files:**
- Create: `src/lib/services/manage.ts`, `src/app/api/v1/videos/[platform]/[remoteId]/route.ts`
- Modify: `src/lib/mcp/server.ts`, `src/components/posts/posts-workspace.tsx`
- Test: `tests/lib/manage-service.test.ts`

**Interfaces:**
- Consumes: Task 3 `updateVideo`/`deleteVideo`/capabilities; Task 2 `updatePost`, `updatePostTarget`, `updateTrackedVideo`.
- Produces:
  - `editVideo(input: { platform: Platform; remotePostId: string; patch: { title?: string; description?: string; tags?: string[]; privacy?: "public"|"unlisted"|"private" } }): Promise<ManageResult>` — on success, if a dashboard post owns that target, `updatePost` with the same title/description.
  - `deleteVideos(input: { targets: Array<{ platform: Platform; remotePostId: string }> }): Promise<Array<{ platform: Platform; remotePostId: string } & ManageResult>>` — on success marks the target/tracked video `removed` (same as sync).
  - Both reject (`{ ok:false, error:"This video was removed on <Platform>" }`) for removed targets/videos without calling the adapter; `{ ok:false, unsupported:true }` passes through.
  - REST: `PATCH /api/v1/videos/:platform/:remoteId` (body = patch) and `DELETE /api/v1/videos/:platform/:remoteId`, scope `posts:write`, owner session or API key via `authorizeRequest`. MCP tools `edit_video` and `delete_video` with the same inputs.
  - `postCommentForTarget` also rejects removed targets with the same error.

- [ ] **Step 1: Write failing tests:**
  - `editVideo` on a youtube target updates the dashboard post's title/description.
  - `editVideo` on instagram returns `unsupported` and does not change the post.
  - `deleteVideos` for youtube+facebook marks both removed and the post removed.
  - `actions on removed targets are rejected`: edit, delete and `postCommentForTarget` on a removed target return/throw the removed error and never call the adapter.
- [ ] **Step 2: Run** `pnpm vitest run tests/lib/manage-service.test.ts` → FAIL.
- [ ] **Step 3: Implement** service, route, MCP tools, comment guard.
- [ ] **Step 4: UI (video detail):** Edit form showing only fields the platform's capabilities allow (Instagram shows "Captions can only be changed in the Instagram app" + link); Delete opens a dialog with a checkbox per platform the video is live on, naming each, and reports per-platform results.
- [ ] **Step 5: Run** `pnpm lint && pnpm test` → pass.
- [ ] **Step 6: Commit** `git commit -m "feat: edit and delete videos across platforms"`

### Task 7: Metrics collection service

**Files:**
- Create: `src/lib/services/metrics.ts`, `src/lib/time.ts`
- Modify: `src/app/api/cron/publish-scheduled/route.ts`
- Test: `tests/lib/metrics-service.test.ts`

**Interfaces:**
- Consumes: Task 2 metric store methods + tracked videos; Task 3 `getVideoMetrics`, `getAccountMetrics`.
- Produces:
  - `manilaDay(date: Date): string` (YYYY-MM-DD via `Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Manila" })`) and `addDays(day: string, n: number): string` in `src/lib/time.ts`.
  - `refreshMetrics(opts?: { maxAgeMinutes?: number; now?: Date }): Promise<{ refreshed: number; skipped: boolean }>` — skips when the newest `fetchedAt` is younger than `maxAgeMinutes` (page: 15, cron: 60); else for each connected non-tiktok account: video metrics for its live videos (published dashboard targets + live tracked videos) and account metrics (`subject: "account"`), `upsertLatestMetrics`, `upsertMetricSnapshots` for `manilaDay(now)`, `pruneMetricSnapshots(addDays(today, -90))`. One platform failing must not stop the others.
  - `getMetricsDashboard(): Promise<MetricsDashboard>`:
    ```ts
    interface MetricsDashboard {
      generatedAt: string;
      tiles: Array<{ key: "views"|"likes"|"comments"|"videosLive"; lifetime: number | null;
        last28: number | null; prev28: number | null; platforms: Platform[] /* which platforms contributed */ }>;
      shareOfViews: Array<{ platform: Platform; views: number }>;
      rows: Array<{ key: string; title: string; thumbnailUrl: string | null; publishedAt: string;
        perPlatform: Partial<Record<Platform, { remotePostId: string; remoteUrl: string | null;
          status: "live"|"removed"; metrics: MetricValues }>>; totalViews: number | null }>;
      hasTrend: boolean;
      needsReconnect: Platform[]; // connected platforms whose account metrics lack views
    }
    ```
    Tiles use account-level numbers (`subject: "account"`): `lifetime` from latest; `last28/prev28` from the adapter's period values when present, otherwise from account snapshots (`day ≤ today` vs `day ≤ today-28`) only when snapshots ≥ 28 days apart exist; else null. `hasTrend` false when every tile's `last28` is null. Rows: one per dashboard post (its targets grouped) + one per tracked video; removed entries keep `status:"removed"` and are excluded from `totalViews` and tiles.
  - `getVideoMetricsHistory(platform: Platform, remotePostId: string): Promise<{ latest: MetricValues | null; days: MetricSnapshotRow[] }>` — latest numbers plus last 28 days of snapshots, oldest first.
  - Cron route calls `refreshMetrics({ maxAgeMinutes: 60 })`. `GET /api/v1/metrics` (Task 8) calls `refreshMetrics({ maxAgeMinutes: 15 })` then `getMetricsDashboard()`.

- [ ] **Step 1: Write failing tests:**
  - `manilaDay(new Date("2026-12-05T16:30:00Z"))` → `"2026-12-06"`; `manilaDay(new Date("2026-12-05T15:59:00Z"))` → `"2026-12-05"`.
  - `snapshots are keyed by Manila day`: two `refreshMetrics` runs at 15:00Z and 17:00Z on 2026-12-05 produce snapshots for two days; two runs at 01:00Z and 03:00Z produce one day.
  - `refreshMetrics` skips when latest `fetchedAt` is 5 minutes old with `maxAgeMinutes: 15`.
  - `missing insight permission yields undefined metrics`: adapter returns `{ likes: 3 }` ⇒ dashboard row metrics `views` undefined and tile `views.platforms` excludes that platform.
  - Dashboard excludes a removed target from `totalViews` and tiles; a post's three targets form one row.
  - `hasTrend` is false with one day of snapshots and no adapter period values.
- [ ] **Step 2: Run** `pnpm vitest run tests/lib/metrics-service.test.ts` → FAIL.
- [ ] **Step 3: Implement** `time.ts`, `metrics.ts`, cron call.
- [ ] **Step 4: Run** `pnpm lint && pnpm test` → pass.
- [ ] **Step 5: Commit** `git commit -m "feat: metrics collection with lifetime totals and Manila-day snapshots"`

### Task 8: Metrics page (Layout A)

**Files:**
- Create: `src/app/api/v1/metrics/route.ts`, `src/app/api/v1/metrics/video/route.ts`, `src/app/metrics/page.tsx`, `src/components/metrics/metrics-dashboard.tsx`
- Modify: `src/components/shell/studio-shell.tsx` (nav item "Metrics", lucide `BarChart3`, between Posts and Connections)
- Modify: `src/lib/auth.ts` / `api-guard` only if a new scope is needed — use existing `posts:read` for `GET /api/v1/metrics`.
- Modify: `src/lib/mcp/server.ts` — tool `get_metrics` returning `MetricsDashboard`.

**Interfaces:**
- Consumes: `getMetricsDashboard`, `refreshMetrics`, `MetricsDashboard` (Task 7); `PlatformBadge`, `PLATFORM_IDENTITY` (Task 1).

Layout (from the approved mockup, styled in the app's existing studio look):
- Summary tiles: Views, Likes, Comments, Videos live — lifetime value large; under it "Last 28 days: X (±Y% vs previous)" when `last28`/`prev28` exist, else "Trends appear after a few days of data". Tile caption lists contributing platforms when not all (e.g. "Likes · YouTube + Instagram").
- Share-of-views bar, segments coloured by `PLATFORM_IDENTITY[p].color`, legend with badges and percentages.
- If `needsReconnect` non-empty: notice "Reconnect <platforms> to see views and reach" linking to `/connections`.
- Tabs: All · YouTube · Facebook · Instagram (badge + colour; active tab underlined in platform colour).
- "All": table rows (thumbnail, title, published date), a column per platform (views; red "Removed" tag when removed; "—" when not on that platform or unavailable), bold Total; sortable by Total and by each platform column (default Total desc).
- Platform tab: rows for that platform only; columns YouTube: Views, Likes, Comments · Facebook: Views, Reactions, Comments · Instagram: Views, Likes, Comments, Shares, Saves, Reach. Missing ⇒ "—".
- Footnote: "Tiles are channel-wide. Table shows your 50 most recent videos per platform."
- Video detail (posts workspace): per-platform metric numbers from `GET /api/v1/metrics/video?platform=&remotePostId=` (wraps `getVideoMetricsHistory`) with a small inline-SVG views sparkline when `days.length >= 2`.
- Row click ⇒ navigate to `/posts?platform=<p>&remotePostId=<id>` or `/posts?postId=<id>` and have the posts workspace preselect it (add that query handling).
- Loading and error states; "Refresh" button calls the API with `?force=1` (maps to `maxAgeMinutes: 0`).

- [ ] **Step 1: Implement** route (`GET`, `authorizeRequest(req, "posts:read")`, `force` param), MCP tool, page, component, nav item, posts preselect.
- [ ] **Step 2: Run** `pnpm lint && pnpm test` → pass.
- [ ] **Step 3: Visual check** with the dev server in demo mode (`DEMO_MODE=true` locally): tabs switch, totals add up across demo data, removed tag renders, row click opens the post.
- [ ] **Step 4: Commit** `git commit -m "feat: metrics page with per-platform tabs and per-video table"`

### Task 9: Rollout

**Files:**
- Modify: `PROGRESS.md`, `README.md` (env/permissions section), `.env.example` (no new vars)

- [ ] **Step 1: Database** — stop any local dev server, then `DATABASE_URL=<DATABASE_URL_UNPOOLED> pnpm db:push` against Neon; expect "Changes applied".
- [ ] **Step 2: Docs** — PROGRESS.md: current deploy (lupus-firestar.vercel.app, Neon Lupa, cron-job.org), features shipped, manual steps below. README: new permissions list.
- [ ] **Step 3: Commit + push** `git commit -m "docs: rollout notes for metrics and management" && git push origin main`.
- [ ] **Step 4: Owner manual steps (report to owner, not automatable):**
  - Meta: add `read_insights` (Manage Pages use case) and `instagram_manage_insights` (Instagram use case) → ensure "Ready for testing" → add both to the Facebook Login for Business configuration → Reconnect Facebook and Instagram.
  - Google: enable **YouTube Analytics API**; add scope `yt-analytics.readonly` to the consent screen → Reconnect YouTube.
- [ ] **Step 5: Production smoke test** after redeploy: Metrics page loads; Posts page shows external videos; a test video deleted on one platform shows "Removed" after the next cron run or page load.

## Out of this plan

- Hashtag popularity (spec §7): build only after the owner obtains Meta App Review for Instagram Public Content Access; separate plan.
