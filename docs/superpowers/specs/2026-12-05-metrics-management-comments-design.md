# Metrics, Video Management, Comment Fixes & First Comment — Design

**Date:** 2026-12-05
**Status:** Draft for owner approval (builder check done; owner answered tracking + totals)
**Builds on:** `2026-12-02-yanu-dashboard-design.md` (existing app: Next.js 15 on Vercel, Neon Postgres via Drizzle, Neon Object Storage, platform adapters in `src/lib/platforms/*`, store abstraction `src/lib/store/*` with Postgres + local demo implementations).

## Why

The dashboard can now publish one Reel to YouTube Shorts, Facebook Reels and Instagram Reels, and the owner's friend (a single creator) uses it day to day. A real publish test exposed the gaps:

- They want one place to see how videos perform, per platform and per video.
- They want to manage videos after posting (edit, delete) without opening three apps.
- Comments on a post sometimes appear to belong to the wrong platform.
- Videos deleted directly on the platforms stay "published" in the dashboard.
- They want a comment posted automatically on every platform when a video goes live (to then pin by hand).

## Goals

1. Fix the comments mix-up.
2. "First comment" on publish, posted to every platform the video went to.
3. Detect videos deleted on a platform and reflect it in the dashboard.
4. Manage videos: list from all connected accounts, edit, delete.
5. A consolidated Metrics page (layout A, below) with lifetime totals and daily-history trends.
6. Platform icons and brand colours everywhere a platform is named.
7. Hashtag popularity — last, optional, gated (see §7).

## Non-goals

- Pinning comments through the API. None of the three official APIs offers it; the friend pins manually. The app only helps by linking to each post.
- Editing Instagram captions (the Instagram Graph API does not support it).
- TikTok (still out of scope).
- Multi-user / multi-account support.
- Paid third-party trend or analytics services.

## Anti-goals (would make this a failure even if it "works")

- Showing a number as "trending" or "popularity" that is not what the platform actually measures.
- Silently erasing a post's record when it disappears from a platform.
- Burning the YouTube API daily quota (10,000 units) so publishing fails later in the day.
- Mixing one platform's comments or numbers into another platform's view.

## Constraints

- Vercel Hobby: the built-in cron runs once a day; an external scheduler (cron-job.org) calls `/api/cron/publish-scheduled` every 5 minutes with `Authorization: Bearer $CRON_SECRET`. Background work must fit in that route.
- Neon free tier: keep stored data small (metadata and numbers only; no media).
- Meta app is in Development mode with a Facebook Login for Business configuration (`META_CONFIG_ID`). Permissions must be "Ready for testing" in the app's use cases and included in that configuration.
- The existing `DEMO_MODE` path (local JSON store + demo adapters) must keep working; every new adapter method needs a demo implementation.
- Preserve the current UI language (the app's existing studio style); new screens should look like part of the same app.

## Decisions made with the owner

| Topic | Decision |
|---|---|
| Pinned comment | Comment is auto-posted on all platforms; pinning is manual on each platform. |
| Metrics layout | **Layout A**: summary tiles + share-of-views bar on top; tabs All · YouTube · Facebook · Instagram; "All" shows one row per video with a column per platform and a bold total; a platform tab shows that platform's own metric columns; clicking a video opens its detail. |
| Platform identity | Every platform mention uses its icon and brand colour (YouTube red, Facebook blue, Instagram magenta/gradient). |
| Metrics data | **Both**: lifetime totals (immediately available) **and** daily snapshots for trends (e.g. last 28 days, change vs the previous period). |
| Hashtag popularity | Wanted "if possible"; build last, honestly labelled. |
| Videos posted outside the dashboard | **Full tracking**: stored, refreshed by the cron, daily snapshots/trends, Removed detection — same as dashboard posts. |
| Metrics summary totals | **Whole channel / account totals** (including older videos), not just the listed videos. |

## 1. Comments mix-up fix

**Diagnosis (from code):**
- `listCommentsForTarget({ postId })` merges comments from all of a post's platforms into one list; the inspector header shows platform links, so another platform's comments look like they belong to the first link.
- `loadComments` in `src/components/posts/posts-workspace.tsx` has no stale-response guard: switching selection while a request is in flight lets the earlier response overwrite the newer selection.

**Behaviour:**
- Comment inspector gets a platform filter: All · YouTube · Facebook · Instagram (only platforms the post is on). Default: All, grouped or clearly badged by platform icon + colour.
- Late responses for a previous selection are discarded (request id / AbortController).
- The comment composer's platform toggles use the same icons.

## 2. First comment on publish

- Compose gets a "First comment" textarea (optional), sent with the publish request and stored on the post.
- After a target reaches `published`, the app posts the comment on that platform as the connected account (YouTube channel, Facebook Page, Instagram account). Instagram targets publish later (container polling, now driven by the cron) — the comment follows when that target is published.
- Per-target comment state is stored: not requested / posted (with remote comment id) / failed (with error). Exactly-once: a target whose first comment is posted must never get it posted again (cron and UI polling can both advance a post).
- A failed first comment does not fail the video. The post detail shows the error and a "Retry comment" action.
- Each published target shows a "Pin on <platform>" link that opens the post on that platform.
- REST `POST /api/v1/posts` and the MCP `publish_reel` tool accept the same optional first-comment field.

## 3. Deleted-video sync

- Each adapter gets an existence check for a remote post id (YouTube `videos.list?id=` returning no item; Meta Graph object lookup returning "does not exist"/code 100).
- Checked when the Posts or Metrics page loads (for the posts displayed) and on each cron run (bounded batch, see quotas).
- A target found missing gets status `removed` with a `removedAt` time. The post's record is kept. The UI shows a red "Removed on <platform>" tag; removed targets are excluded from metric totals.
- A post whose targets are all removed shows as Removed. A "Clear removed" action deletes those records from the dashboard on demand.
- Transient errors (network, 5xx, rate limits, expired token) must never mark a target removed — only an explicit "not found" from the platform.

## 4. Video management

**Listing:** Posts page lists dashboard-created posts plus videos found on the connected accounts (today: 10 per platform; raise to 50 with "load more"/paging). External videos can be selected, commented on, measured, edited and deleted like dashboard ones.

**Tracking external videos (owner decision: full tracking):** videos found on the connected accounts are stored as tracked videos (platform, remote id, title, thumbnail, URL, published time, status), up to the 50 most recent per platform, discovered on each listing and by the cron. They get the same metric refresh, daily snapshots, Removed detection (§3) and "Clear removed" as dashboard posts. A dashboard post's targets and a tracked video must not double-count the same (platform, remote id).

**Edit** (from the video detail):
| Platform | Editable |
|---|---|
| YouTube | title, description, tags, privacy (`videos.update`, keeps existing snippet fields such as category) |
| Facebook | description (Graph `POST /{video-id}`) |
| Instagram | not supported; show "Captions can only be changed in the Instagram app" with a link |

**Delete:** choose which platforms; confirmation dialog naming each platform. YouTube `videos.delete`; Facebook `DELETE /{video-id}`; Instagram via the IG media delete capability Meta announced in Dec 2025 (builder must confirm the exact endpoint and permission; if unavailable for this app, show Instagram as "delete in app" like the caption case). After a successful delete the target is marked `removed` (same as §3).

Edits and deletes are owner-session actions and also exposed on REST/MCP behind the existing API-key scopes (`posts:write`).

## 5. Metrics

**Collected per platform per video:**
| Platform | Metrics | Permission needed |
|---|---|---|
| YouTube | views, likes, comments | current scopes |
| Facebook | views (plays), reactions, comments | add `read_insights` (Ready for testing in the app) |
| Instagram | likes, comments now; views/plays, reach, shares, saves | add `instagram_manage_insights` |

Both new Meta permissions must be added to the adapters' scopes, the Meta use cases and the Facebook Login for Business configuration; the owner then reconnects Facebook and Instagram once. Until reconnected, the UI shows the metrics it can get and a "Reconnect to see views" hint, never zeros.

**Summary totals (owner decision: whole channel / account):** the summary tiles, share-of-views bar and trend figures use account-level numbers, not sums of listed videos:
- YouTube: channel statistics (lifetime views, video count) from the Data API; period metrics (views, likes, comments for the last 28 days and the previous 28) from the **YouTube Analytics API**, which needs the `yt-analytics.readonly` scope and enabling that API in Google Cloud (owner reconnects YouTube once).
- Facebook: Page-level video/views and engagement insights (`read_insights`).
- Instagram: account-level insights (views, reach, interactions) (`instagram_manage_insights`).
- Where a platform does not expose a given account-level metric, that tile shows the platforms it covers (e.g. "Likes · YouTube + Instagram") rather than a misleading total. Exact insight metric names are for the builder to confirm against current docs.
- The per-video table still lists the tracked videos (capped at 50 per platform); the page states that the table shows recent videos while the tiles are channel-wide.

**Storage:**
- Latest lifetime numbers per (platform, remote post id) with fetched-at time.
- One snapshot row per (platform, remote post id, day), and one per (platform, account, day) for account-level totals. Kept for 90 days, then pruned.
- A "day" is a calendar day in **Asia/Manila** time.

**Refresh:** on Metrics/Posts page load if older than ~15 minutes; the cron refreshes all live videos at most once per hour and writes the daily snapshot once per day. Respect the YouTube quota (batch `videos.list` up to 50 ids per call = 1 unit).

**Metrics page (layout A):**
- New sidebar item "Metrics".
- Summary tiles: views, likes, comments, videos live. Each tile shows lifetime total and, when history exists, the last-28-days figure with change vs the previous 28 days. Until enough history exists, show "Trends appear after a few days of data" rather than fake deltas.
- Share-of-views bar coloured by platform.
- Tabs All · YouTube · Facebook · Instagram with icons and colours.
- "All": one row per video (thumbnail, title), a column per platform, bold total. Removed platforms show the Removed tag instead of a number. Sortable by total and by each platform.
- Platform tab: that platform's own columns from the table above.
- Clicking a row opens the video detail: per-platform numbers (with a small trend line when history exists), comments (filtered as in §1), edit/delete, first-comment status, "Pin on …" links.

**Cross-platform grouping:** a dashboard-created post groups its targets into one row. Videos posted outside the dashboard appear as one row per platform (no automatic cross-platform matching).

## 6. Platform icons and colours

A single shared platform-identity helper (icon component + colour) used by: comments list and composer, post target chips, Compose platform toggles, Connections cards, Metrics tabs/columns/bar. Icons come from the icon library the app already uses (`lucide-react`); no new dependency unless a platform icon is missing there.

## 7. Hashtag popularity (last, optional)

- Real total post counts are not available from any official API.
- Instagram: hashtag search + `recent_media` gives a recent-activity signal; requires Meta App Review for **Instagram Public Content Access**; capped at 30 unique hashtags per rolling 7 days.
- YouTube: only an approximate search result count, costing ~100 quota units per lookup.
- Facebook: none.
- If built: show an "activity" indicator labelled with what it measures and its source, cached for 7 days, never called "trending". Build only after §1–6 ship and Meta approval exists for the Instagram part.

## Left to the builder

- Exact table/column names and migration shape (Drizzle `db:push` is the current workflow).
- How the cron route batches work within its time budget, as long as quotas and the exactly-once rule hold.
- Exact visual details within the existing style; chart rendering approach for the small trend lines.
- Paging mechanics for listing external videos.
- Test strategy (the repo uses Vitest with a local demo store; new logic should come with focused tests).

## Calls made by Claude (owner can override)

- Removed videos are kept and tagged, not erased (with a "Clear removed" action).
- Days (snapshots, 28-day windows) are counted in Asia/Manila time.
- Editing title/description from the dashboard also updates the dashboard's stored copy.
- TikTok targets are skipped by all new features.
- Facebook "not found" (code 100) marks a video Removed only if the same Page token can still read the Page itself.
- Metrics history kept 90 days.
- Lists cap at 50 recent videos per platform.
- External videos are not matched across platforms.
- Build order: §1 → §2 → §3 → §4 → §5 (+§6 alongside) → §7.
