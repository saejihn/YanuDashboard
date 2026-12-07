import { getStore } from "@/lib/store";
import {
  METRIC_KEYS,
  type MetricRow,
  type MetricSnapshotRow,
  type MetricValues,
  type Platform,
} from "@/lib/store/types";
import { addDays, manilaDay } from "@/lib/time";
import { ensureFreshAccountToken } from "./publish";
import { adapterFor, connectedAccounts, RECENT_POST_SCAN, type SyncOptions } from "./sync";

/** Account-level rows: lifetime totals, plus the platform's own 28-day windows when it has them. */
const ACCOUNT = "account";
const ACCOUNT_LAST28 = "account:last28";
const ACCOUNT_PREV28 = "account:prev28";

type TileKey = "views" | "likes" | "comments";
const TILE_KEYS: TileKey[] = ["views", "likes", "comments"];


/** shortcut: "all time" charts cover 5 years; raise this or archive if older history matters. */
const SNAPSHOT_RETENTION_DAYS = 5 * 365;

export interface MetricsTile {
  key: TileKey | "videosLive";
  lifetime: number | null;
  last28: number | null;
  prev28: number | null;
  /** Platforms whose numbers are in this tile. */
  platforms: Platform[];
}

export interface MetricsDashboard {
  generatedAt: string;
  /** When the newest stored numbers were fetched from the platforms; null before the first refresh. */
  updatedAt: string | null;
  tiles: MetricsTile[];
  /** Per-platform summary tiles so switching tabs updates the top numbers too. */
  tilesByPlatform: Partial<Record<Platform, MetricsTile[]>>;
  shareOfViews: Array<{ platform: Platform; views: number }>;
  rows: Array<{
    key: string;
    title: string;
    thumbnailUrl: string | null;
    publishedAt: string;
    perPlatform: Partial<
      Record<
        Platform,
        { remotePostId: string; remoteUrl: string | null; status: "live" | "removed"; metrics: MetricValues }
      >
    >;
    totalViews: number | null;
  }>;
  hasTrend: boolean;
  /** Connected platforms with no view numbers at all (usually a missing insights permission). */
  needsReconnect: Platform[];
}

function valuesOf(row: MetricValues | undefined): MetricValues {
  const out: MetricValues = {};
  for (const k of METRIC_KEYS) if (typeof row?.[k] === "number") out[k] = row[k];
  return out;
}

/** Fill each metric the account call did not give with the sum of the videos that have it. */
function withVideoSums(account: MetricValues, videos: MetricValues[]): MetricValues {
  const out = valuesOf(account);
  for (const k of METRIC_KEYS) {
    if (out[k] !== undefined) continue;
    const known = videos.map((v) => v[k]).filter((v): v is number => typeof v === "number");
    if (known.length > 0) out[k] = known.reduce((a, b) => a + b, 0);
  }
  return out;
}

/** Live videos the dashboard tracks, per platform (dashboard targets first, then external ones). */
async function liveVideoIds(): Promise<Map<Platform, string[]>> {
  const store = getStore();
  const ids = new Map<Platform, Set<string>>();
  const add = (p: Platform, id: string) => {
    if (!ids.has(p)) ids.set(p, new Set());
    ids.get(p)!.add(id);
  };
  for (const post of await store.listPostsWithTargets(RECENT_POST_SCAN)) {
    for (const t of post.targets) {
      if (t.status === "published" && t.remotePostId && t.platform !== "tiktok") add(t.platform, t.remotePostId);
    }
  }
  for (const v of await store.listTrackedVideos()) add(v.platform, v.remotePostId);
  return new Map([...ids].map(([p, s]) => [p, [...s]]));
}

export async function refreshMetrics(
  opts: SyncOptions & { maxAgeMinutes?: number; now?: Date } = {},
): Promise<{ refreshed: number; skipped: boolean }> {
  const store = getStore();
  const now = opts.now ?? new Date();
  const maxAgeMs = (opts.maxAgeMinutes ?? 15) * 60_000;
  const newest = Math.max(0, ...(await store.listLatestMetrics()).map((r) => r.fetchedAt.getTime()));
  if (newest > 0 && now.getTime() - newest < maxAgeMs) return { refreshed: 0, skipped: true };

  const today = manilaDay(now);
  const idsByPlatform = await liveVideoIds();
  const latest: MetricRow[] = [];
  const snapshots: MetricSnapshotRow[] = [];
  let refreshed = 0;

  // Platforms are independent: fetch them in parallel, then write once.
  await Promise.all([...(await connectedAccounts())].map(async ([platform, account]) => {
    try {
      const adapter = adapterFor(platform, opts);
      const fresh = await ensureFreshAccountToken(account, adapter);
      const ids = idsByPlatform.get(platform) ?? [];
      const videoMetrics = adapter.getVideoMetrics && ids.length > 0 ? await adapter.getVideoMetrics(fresh, ids) : {};
      const accountMetrics = adapter.getAccountMetrics ? await adapter.getAccountMetrics(fresh) : { lifetime: {} };

      for (const [id, values] of Object.entries(videoMetrics)) {
        const metrics = valuesOf(values);
        latest.push({ platform, subject: id, fetchedAt: now, ...metrics });
        snapshots.push({ platform, subject: id, day: today, ...metrics });
        refreshed++;
      }
      const lifetime = withVideoSums(accountMetrics.lifetime, Object.values(videoMetrics));
      latest.push({ platform, subject: ACCOUNT, fetchedAt: now, ...lifetime });
      snapshots.push({ platform, subject: ACCOUNT, day: today, ...lifetime });
      if (accountMetrics.last28) latest.push({ platform, subject: ACCOUNT_LAST28, fetchedAt: now, ...valuesOf(accountMetrics.last28) });
      if (accountMetrics.prev28) latest.push({ platform, subject: ACCOUNT_PREV28, fetchedAt: now, ...valuesOf(accountMetrics.prev28) });
    } catch {
      // one platform failing must not stop the others
    }
  }));

  await store.upsertLatestMetrics(latest);
  await store.upsertMetricSnapshots(snapshots);
  // Videos chart all-time history, so keep snapshots for years (a few MB per year).
  await store.pruneMetricSnapshots(addDays(today, -SNAPSHOT_RETENTION_DAYS));
  return { refreshed, skipped: false };
}

/** The snapshot on `day`, or the closest earlier one within 3 days (the cron can miss a day). */
function snapshotNear(rows: MetricSnapshotRow[], day: string): MetricSnapshotRow | undefined {
  const floor = addDays(day, -3);
  return rows.filter((r) => r.day <= day && r.day >= floor).sort((a, b) => b.day.localeCompare(a.day))[0];
}

/** Cross-posted copies are matched only when published this close together. */
const SAME_VIDEO_WINDOW_MS = 5 * 86_400_000;

/** Lowercase words only: hashtags, emoji and punctuation removed. */
function normalizeTitle(text: string): string {
  return text
    .toLowerCase()
    .replace(/#\S+/g, " ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/** Equal, or one is a cut-off start of the other (Facebook/Instagram titles are truncated captions). */
function sameTitle(a: string, b: string): boolean {
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  return short.length >= 15 && long.startsWith(short);
}

export async function getMetricsDashboard(now: Date = new Date()): Promise<MetricsDashboard> {
  const store = getStore();
  const today = manilaDay(now);
  const [accounts, latestRows, allSnaps] = await Promise.all([
    connectedAccounts(),
    store.listLatestMetrics(),
    store.listMetricSnapshots(addDays(today, -60)),
  ]);
  const latestBy = new Map(latestRows.map((r) => [`${r.platform}|${r.subject}`, valuesOf(r)]));
  const accountSnaps = allSnaps.filter((r) => r.subject === ACCOUNT);

  // Tiles: whole-account numbers per connected platform.
  const tileValueFor = (platform: Platform, key: TileKey) => {
    const lifetime = latestBy.get(`${platform}|${ACCOUNT}`)?.[key];
    if (lifetime === undefined) return null;
    let last = latestBy.get(`${platform}|${ACCOUNT_LAST28}`)?.[key];
    let prev = latestBy.get(`${platform}|${ACCOUNT_PREV28}`)?.[key];
    if (last === undefined) {
      // Fall back to our own daily history once it spans 28+ days.
      const snaps = accountSnaps.filter((s) => s.platform === platform);
      const [a, b, c] = [today, addDays(today, -28), addDays(today, -56)].map((d) => snapshotNear(snaps, d)?.[key]);
      if (a !== undefined && b !== undefined) last = a - b;
      if (b !== undefined && c !== undefined) prev = b - c;
    }
    return { lifetime, last28: last ?? null, prev28: prev ?? null };
  };

  const tiles: MetricsTile[] = TILE_KEYS.map((key) => {
    const tile: MetricsTile = { key, lifetime: null, last28: null, prev28: null, platforms: [] };
    for (const platform of accounts.keys()) {
      const val = tileValueFor(platform, key);
      if (!val) continue;
      tile.platforms.push(platform);
      tile.lifetime = (tile.lifetime ?? 0) + val.lifetime;
      if (val.last28 !== null) tile.last28 = (tile.last28 ?? 0) + val.last28;
      if (val.prev28 !== null) tile.prev28 = (tile.prev28 ?? 0) + val.prev28;
    }
    return tile;
  });

  // Rows: one per dashboard post (targets grouped) and one per external video.
  const rows: MetricsDashboard["rows"] = [];
  const seen = new Set<string>();
  for (const post of await store.listPostsWithTargets(RECENT_POST_SCAN)) {
    const perPlatform: MetricsDashboard["rows"][number]["perPlatform"] = {};
    for (const t of post.targets) {
      if (!t.remotePostId || t.platform === "tiktok" || (t.status !== "published" && t.status !== "removed")) continue;
      seen.add(`${t.platform}|${t.remotePostId}`);
      perPlatform[t.platform] = {
        remotePostId: t.remotePostId,
        remoteUrl: t.remoteUrl,
        status: t.status === "removed" ? "removed" : "live",
        metrics: latestBy.get(`${t.platform}|${t.remotePostId}`) ?? {},
      };
    }
    if (Object.keys(perPlatform).length === 0) continue;
    const firstPublished = post.targets.map((t) => t.publishedAt).filter((d): d is Date => d !== null).sort((a, b) => a.getTime() - b.getTime())[0];
    rows.push({
      key: `post:${post.id}`,
      title: post.title || post.description || "Untitled Reel",
      thumbnailUrl: post.media?.thumbnailUrl ?? null,
      publishedAt: (firstPublished ?? post.createdAt).toISOString(),
      perPlatform,
      totalViews: null,
    });
  }
  // A video uploaded separately to each platform (outside the dashboard) is one row when titles match
  // and the uploads are close in time; each platform appears at most once per row.
  const external = (await store.listTrackedVideos({ includeRemoved: true }))
    .filter((v) => !seen.has(`${v.platform}|${v.remotePostId}`))
    .sort((a, b) => a.publishedAt.getTime() - b.publishedAt.getTime());
  const groups: Array<{ title: string; videos: typeof external }> = [];
  for (const v of external) {
    const title = normalizeTitle(v.title || v.caption);
    const group = groups.find(
      (g) =>
        !g.videos.some((o) => o.platform === v.platform) &&
        Math.abs(g.videos[0].publishedAt.getTime() - v.publishedAt.getTime()) <= SAME_VIDEO_WINDOW_MS &&
        sameTitle(g.title, title),
    );
    if (group) group.videos.push(v);
    else groups.push({ title, videos: [v] });
  }
  for (const { videos } of groups) {
    // YouTube titles carry the fewest hashtags/emoji, so they read best.
    const named = videos.find((v) => v.platform === "youtube") ?? videos[0];
    const perPlatform: MetricsDashboard["rows"][number]["perPlatform"] = {};
    for (const v of videos) {
      perPlatform[v.platform] = {
        remotePostId: v.remotePostId,
        remoteUrl: v.remoteUrl,
        status: v.status,
        metrics: latestBy.get(`${v.platform}|${v.remotePostId}`) ?? {},
      };
    }
    rows.push({
      key: `${videos[0].platform}:${videos[0].remotePostId}`,
      title: named.title || named.caption || "Untitled video",
      thumbnailUrl: named.thumbnailUrl ?? videos.find((v) => v.thumbnailUrl)?.thumbnailUrl ?? null,
      publishedAt: videos[0].publishedAt.toISOString(),
      perPlatform,
      totalViews: null,
    });
  }
  for (const row of rows) {
    const views = Object.values(row.perPlatform)
      .filter((p) => p.status === "live" && typeof p.metrics.views === "number")
      .map((p) => p.metrics.views!);
    row.totalViews = views.length > 0 ? views.reduce((a, b) => a + b, 0) : null;
  }
  rows.sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));

  const liveByPlatform = new Map<Platform, number>();
  for (const row of rows) {
    for (const [p, cell] of Object.entries(row.perPlatform) as Array<[Platform, { status: string }]>) {
      if (cell.status === "live") liveByPlatform.set(p, (liveByPlatform.get(p) ?? 0) + 1);
    }
  }
  const liveTotal = [...liveByPlatform.values()].reduce((a, b) => a + b, 0);
  tiles.push({
    key: "videosLive",
    lifetime: liveTotal,
    last28: null,
    prev28: null,
    platforms: [...liveByPlatform.keys()],
  });

  const viewsTile = tiles.find((t) => t.key === "views")!;
  const shareOfViews = viewsTile.platforms
    .map((platform) => ({ platform, views: latestBy.get(`${platform}|${ACCOUNT}`)?.views ?? 0 }))
    .filter((s) => s.views > 0)
    .sort((a, b) => b.views - a.views);

  const tilesByPlatform: MetricsDashboard["tilesByPlatform"] = {};
  for (const platform of new Set<Platform>([...accounts.keys(), ...liveByPlatform.keys()])) {
    const platformTiles: MetricsTile[] = TILE_KEYS.map((key) => {
      const val = tileValueFor(platform, key);
      return val
        ? { key, lifetime: val.lifetime, last28: val.last28, prev28: val.prev28, platforms: [platform] }
        : { key, lifetime: null, last28: null, prev28: null, platforms: [] };
    });
    platformTiles.push({
      key: "videosLive",
      lifetime: liveByPlatform.get(platform) ?? 0,
      last28: null,
      prev28: null,
      platforms: liveByPlatform.has(platform) ? [platform] : [],
    });
    tilesByPlatform[platform] = platformTiles;
  }

  const newest = Math.max(0, ...latestRows.map((r) => r.fetchedAt.getTime()));
  return {
    generatedAt: now.toISOString(),
    updatedAt: newest > 0 ? new Date(newest).toISOString() : null,
    tiles,
    tilesByPlatform,
    shareOfViews,
    rows,
    hasTrend: tiles.some((t) => t.last28 !== null),
    needsReconnect: [...accounts.keys()].filter((p) => latestBy.get(`${p}|${ACCOUNT}`)?.views === undefined),
  };
}

export async function getVideoMetricsHistory(
  platform: Platform,
  remotePostId: string,
  now: Date = new Date(),
): Promise<{ latest: MetricValues | null; days: MetricSnapshotRow[] }> {
  const store = getStore();
  const latestRow = (await store.listLatestMetrics()).find(
    (r) => r.platform === platform && r.subject === remotePostId,
  );
  const days = (await store.listMetricSnapshots(addDays(manilaDay(now), -SNAPSHOT_RETENTION_DAYS)))
    .filter((r) => r.platform === platform && r.subject === remotePostId)
    .sort((a, b) => a.day.localeCompare(b.day));
  return { latest: latestRow ? valuesOf(latestRow) : null, days };
}
