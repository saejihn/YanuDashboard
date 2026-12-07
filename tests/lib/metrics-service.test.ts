import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { LocalDemoStore } from "@/lib/store/local-demo";
import { setStoreForTesting } from "@/lib/store";
import { getMetricsDashboard, getVideoMetricsHistory, refreshMetrics } from "@/lib/services/metrics";
import { createDemoAdapter } from "@/lib/platforms/demo";
import type { AccountMetrics, PlatformAdapter } from "@/lib/platforms/types";
import type { MetricValues, Platform } from "@/lib/store/types";

const tempDirs: string[] = [];

function setupSeededStore(): LocalDemoStore {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "yanu-metrics-"));
  tempDirs.push(dir);
  const store = new LocalDemoStore(path.join(dir, "store.json"), true);
  setStoreForTesting(store);
  return store;
}

afterEach(() => {
  setStoreForTesting(null);
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && fs.existsSync(dir)) fs.rmSync(dir, { recursive: true, force: true });
  }
});

type Stub = { video?: MetricValues; account?: AccountMetrics };

function stubs(per: Partial<Record<Platform, Stub>>, fallback: Stub = { video: { views: 10, likes: 1, comments: 1 }, account: { lifetime: {} } }) {
  return {
    adapterOverride: (platform: Platform): PlatformAdapter => {
      const cfg = per[platform] ?? fallback;
      return {
        ...createDemoAdapter(platform),
        getVideoMetrics: async (_a, ids) => Object.fromEntries(ids.map((id) => [id, { ...cfg.video }])),
        getAccountMetrics: async () => cfg.account ?? { lifetime: {} },
      };
    },
  };
}

describe("metrics service", () => {
  it("snapshots are keyed by Manila day", async () => {
    const store = setupSeededStore();
    const opts = { ...stubs({}), maxAgeMinutes: 0 };
    await refreshMetrics({ ...opts, now: new Date("2026-12-05T15:00:00Z") });
    await refreshMetrics({ ...opts, now: new Date("2026-12-05T17:00:00Z") });
    const days = new Set((await store.listMetricSnapshots("2026-01-01")).map((s) => s.day));
    expect([...days].sort()).toEqual(["2026-12-05", "2026-12-06"]);

    const store2 = setupSeededStore();
    await refreshMetrics({ ...opts, now: new Date("2026-12-05T01:00:00Z") });
    await refreshMetrics({ ...opts, now: new Date("2026-12-05T03:00:00Z") });
    const days2 = new Set((await store2.listMetricSnapshots("2026-01-01")).map((s) => s.day));
    expect([...days2]).toEqual(["2026-12-05"]);
  });

  it("skips a refresh when the latest numbers are younger than maxAgeMinutes", async () => {
    setupSeededStore();
    const now = new Date("2026-12-05T03:00:00Z");
    expect((await refreshMetrics({ ...stubs({}), now })).skipped).toBe(false);
    const again = await refreshMetrics({ ...stubs({}), now: new Date(now.getTime() + 5 * 60_000), maxAgeMinutes: 15 });
    expect(again).toEqual({ refreshed: 0, skipped: true });
  });

  it("missing insight permission yields undefined metrics, not zeros", async () => {
    setupSeededStore();
    await refreshMetrics(stubs({ facebook: { video: { likes: 3 }, account: { lifetime: {} } } }));
    const dash = await getMetricsDashboard();
    const row = dash.rows.find((r) => r.perPlatform.facebook)!;
    expect(row.perPlatform.facebook!.metrics.likes).toBe(3);
    expect(row.perPlatform.facebook!.metrics.views).toBeUndefined();
    const views = dash.tiles.find((t) => t.key === "views")!;
    expect(views.platforms).not.toContain("facebook");
    expect(views.platforms).toContain("youtube");
    expect(dash.tiles.find((t) => t.key === "likes")!.platforms).toContain("facebook");
    expect(dash.needsReconnect).toContain("facebook");
  });

  it("groups a post's targets into one row and leaves removed videos out of totals", async () => {
    const store = setupSeededStore();
    const [post] = await store.listPostsWithTargets(1);
    const fb = post.targets.find((t) => t.platform === "facebook")!;
    await store.updatePostTarget(fb.id, { status: "removed", removedAt: new Date() });
    await refreshMetrics(stubs({}));
    const dash = await getMetricsDashboard();
    const rows = dash.rows.filter((r) => r.key === `post:${post.id}`);
    expect(rows).toHaveLength(1);
    expect(Object.keys(rows[0].perPlatform).sort()).toEqual(["facebook", "instagram", "youtube"]);
    expect(rows[0].perPlatform.facebook!.status).toBe("removed");
    expect(rows[0].totalViews).toBe(20);
    expect(dash.tiles.find((t) => t.key === "views")!.lifetime).toBe(20);
    expect(dash.tiles.find((t) => t.key === "videosLive")!.lifetime).toBe(2);
    expect(dash.shareOfViews.map((s) => s.platform).sort()).toEqual(["instagram", "youtube"]);
  });

  it("puts the same video uploaded separately to each platform on one row", async () => {
    const store = setupSeededStore();
    const v = (platform: Platform, id: string, title: string, day: string) => ({
      platform, remotePostId: id, title, caption: "", remoteUrl: `https://example.com/${id}`, thumbnailUrl: null, publishedAt: new Date(`${day}T12:00:00Z`),
    });
    await store.upsertTrackedVideos([
      v("youtube", "y1", "He Wore a Gas Mask on His Bike and Broke Enigma #shorts #history", "2026-11-21"),
      v("facebook", "f1", "He Wore a Gas Mask on His Bike… and Broke Enigma 🚲", "2026-11-20"),
      v("instagram", "i1", "He Wore a Gas Mask on His Bike… and Broke Enigma #reels", "2026-11-22"),
      // same title, but weeks apart: a different upload
      v("instagram", "i2", "He Wore a Gas Mask on His Bike… and Broke Enigma #reels", "2026-10-01"),
      // a second YouTube copy can't share the row with y1
      v("youtube", "y2", "He Wore a Gas Mask on His Bike and Broke Enigma", "2026-11-21"),
      v("facebook", "f2", "Something else entirely about bikes", "2026-11-21"),
    ]);
    await refreshMetrics(stubs({}));
    const dash = await getMetricsDashboard();
    const has = (id: string) => dash.rows.filter((r) => Object.values(r.perPlatform).some((c) => c.remotePostId === id));
    const merged = has("y1")[0];
    expect(Object.keys(merged.perPlatform).sort()).toEqual(["facebook", "instagram", "youtube"]);
    expect(merged.perPlatform.facebook!.remotePostId).toBe("f1");
    expect(merged.perPlatform.instagram!.remotePostId).toBe("i1");
    expect(merged.totalViews).toBe(30);
    expect(merged.publishedAt.slice(0, 10)).toBe("2026-11-20");
    for (const lone of ["i2", "y2", "f2"]) expect(Object.keys(has(lone)[0].perPlatform)).toHaveLength(1);
  });

  it("prefers account-level totals over video sums", async () => {
    setupSeededStore();
    await refreshMetrics(stubs({ youtube: { video: { views: 10 }, account: { lifetime: { views: 5000 } } } }));
    const views = (await getMetricsDashboard()).tiles.find((t) => t.key === "views")!;
    expect(views.lifetime).toBe(5000 + 10 + 10);
  });

  it("has no trend with one day of data and no period values from the platforms", async () => {
    setupSeededStore();
    await refreshMetrics(stubs({}));
    const dash = await getMetricsDashboard();
    expect(dash.hasTrend).toBe(false);
    expect(dash.tiles.every((t) => t.last28 === null)).toBe(true);
  });

  it("uses platform 28-day values when the platform provides them", async () => {
    setupSeededStore();
    await refreshMetrics(
      stubs({ youtube: { video: { views: 10 }, account: { lifetime: { views: 100 }, last28: { views: 40 }, prev28: { views: 30 } } } }),
    );
    const dash = await getMetricsDashboard();
    const views = dash.tiles.find((t) => t.key === "views")!;
    expect(dash.hasTrend).toBe(true);
    expect(views.last28).toBe(40);
    expect(views.prev28).toBe(30);
  });

  it("getVideoMetricsHistory returns latest numbers and the day series", async () => {
    const store = setupSeededStore();
    const [post] = await store.listPostsWithTargets(1);
    const yt = post.targets.find((t) => t.platform === "youtube")!;
    await refreshMetrics(stubs({}));
    const history = await getVideoMetricsHistory("youtube", yt.remotePostId!);
    expect(history.latest?.views).toBe(10);
    expect(history.days).toHaveLength(1);
  });

  it("populates per-platform tiles so switching tabs shows only that platform's numbers", async () => {
    setupSeededStore();
    await refreshMetrics(
      stubs({
        youtube: { video: { views: 100, likes: 10, comments: 2 }, account: { lifetime: { views: 500, likes: 50, comments: 5 }, last28: { views: 80 }, prev28: { views: 40 } } },
        instagram: { video: { views: 20, likes: 4, comments: 1 }, account: { lifetime: { views: 20, likes: 4, comments: 1 } } },
        facebook: { video: { likes: 3, comments: 0 }, account: { lifetime: {} } },
      }),
    );
    const dash = await getMetricsDashboard();
    const yt = dash.tilesByPlatform.youtube!;
    expect(yt.find((t) => t.key === "views")).toMatchObject({ lifetime: 500, last28: 80, prev28: 40 });
    expect(yt.find((t) => t.key === "likes")?.lifetime).toBe(50);
    expect(yt.find((t) => t.key === "videosLive")?.lifetime).toBe(1);

    const ig = dash.tilesByPlatform.instagram!;
    expect(ig.find((t) => t.key === "views")).toMatchObject({ lifetime: 20, last28: null, prev28: null });
    expect(ig.find((t) => t.key === "likes")?.lifetime).toBe(4);

    const fb = dash.tilesByPlatform.facebook!;
    expect(fb.find((t) => t.key === "views")?.lifetime).toBeNull();
    expect(fb.find((t) => t.key === "likes")?.lifetime).toBe(3);
  });
});
