import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { LocalDemoStore } from "@/lib/store/local-demo";
import { setStoreForTesting } from "@/lib/store";
import { discoverExternalVideos, syncRemovedVideos } from "@/lib/services/sync";
import { executePostTargets, retryPostTarget } from "@/lib/services/publish";
import { createDemoAdapter } from "@/lib/platforms/demo";
import type { PlatformAdapter, RemotePost, VideoStatus } from "@/lib/platforms/types";
import type { Platform } from "@/lib/store/types";

const tempDirs: string[] = [];

function setupSeededStore(): LocalDemoStore {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "yanu-sync-"));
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

function stub(opts: { status?: VideoStatus; recent?: (p: Platform) => RemotePost[] }) {
  const checked: string[] = [];
  const adapterOverride = (platform: Platform): PlatformAdapter => ({
    ...createDemoAdapter(platform),
    getVideoStatus: async (_a, id) => {
      checked.push(`${platform}:${id}`);
      return opts.status ?? "live";
    },
    listRecentPosts: async () => opts.recent?.(platform) ?? [],
  });
  return { checked, adapterOverride };
}

const remote = (platform: Platform, remotePostId: string): RemotePost => ({
  platform,
  remotePostId,
  title: remotePostId,
  caption: "",
  remoteUrl: `https://example.com/${remotePostId}`,
  thumbnailUrl: null,
  publishedAt: "2026-12-01T00:00:00Z",
});

describe("sync service", () => {
  it("marks every target removed and the post removed when all are missing", async () => {
    const store = setupSeededStore();
    const [seeded] = await store.listPostsWithTargets(1);
    const { adapterOverride } = stub({ status: "missing" });
    const res = await syncRemovedVideos({ adapterOverride });
    expect(res.removed).toHaveLength(3);
    const after = await store.getPostWithTargets(seeded.id);
    expect(after?.status).toBe("removed");
    for (const t of after!.targets) {
      expect(t.status).toBe("removed");
      expect(t.removedAt).toBeInstanceOf(Date);
    }
  });

  it("transient errors never mark removed", async () => {
    const store = setupSeededStore();
    const [seeded] = await store.listPostsWithTargets(1);
    const { adapterOverride } = stub({ status: "unknown" });
    const res = await syncRemovedVideos({ adapterOverride });
    expect(res.removed).toEqual([]);
    const after = await store.getPostWithTargets(seeded.id);
    expect(after?.status).toBe("published");
    for (const t of after!.targets) {
      expect(t.status).toBe("published");
      expect(t.checkedAt).toBeInstanceOf(Date);
    }
  });

  it("skips a video checked 2 minutes ago", async () => {
    const store = setupSeededStore();
    const [seeded] = await store.listPostsWithTargets(1);
    const yt = seeded.targets.find((t) => t.platform === "youtube")!;
    await store.updatePostTarget(yt.id, { checkedAt: new Date(Date.now() - 2 * 60_000) });
    const { checked, adapterOverride } = stub({ status: "live" });
    await syncRemovedVideos({ adapterOverride });
    expect(checked).not.toContain(`youtube:${yt.remotePostId}`);
    expect(checked).toHaveLength(2);
  });

  it("checks tracked videos too and respects maxChecks", async () => {
    const store = setupSeededStore();
    await store.upsertTrackedVideos([
      { ...remote("youtube", "ext1"), publishedAt: new Date("2026-12-01") },
    ]);
    const { checked, adapterOverride } = stub({ status: "missing" });
    const res = await syncRemovedVideos({ adapterOverride, maxChecks: 10 });
    expect(checked).toContain("youtube:ext1");
    expect((await store.listTrackedVideos({ includeRemoved: true }))[0].status).toBe("removed");
    expect(res.checked).toBe(4);
    const limited = stub({ status: "live" });
    setupSeededStore();
    expect((await syncRemovedVideos({ adapterOverride: limited.adapterOverride, maxChecks: 1 })).checked).toBe(1);
  });

  it("a platform suddenly reporting most videos missing is treated as lost access, not deletions", async () => {
    const store = setupSeededStore();
    await store.upsertTrackedVideos(
      ["a", "b", "c", "d", "e", "f"].map((id) => ({ ...remote("instagram", `ig_${id}`), publishedAt: new Date("2026-12-01") })),
    );
    const { adapterOverride } = stub({ status: "missing" });
    const res = await syncRemovedVideos({ adapterOverride, maxChecks: 40 });
    expect(res.removed.filter((r) => r.platform === "instagram")).toEqual([]);
    const ig = (await store.listTrackedVideos({ platform: "instagram", includeRemoved: true }));
    expect(ig.every((v) => v.status === "live")).toBe(true);
  });

  it("discovery brings back a video wrongly marked removed when the platform lists it again", async () => {
    const store = setupSeededStore();
    const [seeded] = await store.listPostsWithTargets(1);
    const yt = seeded.targets.find((t) => t.platform === "youtube")!;
    await store.upsertTrackedVideos([{ ...remote("youtube", "ext_back"), publishedAt: new Date("2026-12-01") }]);
    await syncRemovedVideos({ adapterOverride: stub({ status: "missing" }).adapterOverride });
    const { adapterOverride } = stub({
      recent: (p) => (p === "youtube" ? [remote("youtube", "ext_back"), remote("youtube", yt.remotePostId!)] : []),
    });
    await discoverExternalVideos({ adapterOverride });
    const tracked = await store.listTrackedVideos({ platform: "youtube", includeRemoved: true });
    expect(tracked.find((v) => v.remotePostId === "ext_back")?.status).toBe("live");
    const after = await store.getPostWithTargets(seeded.id);
    const target = after!.targets.find((t) => t.platform === "youtube")!;
    expect(target.status).toBe("published");
    expect(target.removedAt).toBeNull();
    expect(after!.status).not.toBe("removed");
  });

  it("a disconnected platform's videos do not crowd out checks for connected ones", async () => {
    const store = setupSeededStore();
    await store.upsertTrackedVideos(
      Array.from({ length: 5 }, (_, i) => ({ ...remote("instagram", `old_${i}`), publishedAt: new Date("2026-11-01") })),
    );
    await store.deletePlatformAccount("instagram");
    const { checked, adapterOverride } = stub({ status: "live" });
    await syncRemovedVideos({ adapterOverride, maxChecks: 2 });
    expect(checked).toHaveLength(2);
    expect(checked.some((c) => c.startsWith("instagram:"))).toBe(false);
  });

  it("discoverExternalVideos stores only videos not already on a dashboard target", async () => {
    const store = setupSeededStore();
    const { adapterOverride } = stub({
      recent: (p) => (p === "youtube" ? [remote("youtube", "yt_demo_vid_101"), remote("youtube", "new_1")] : []),
    });
    expect(await discoverExternalVideos({ adapterOverride })).toBe(1);
    const tracked = await store.listTrackedVideos();
    expect(tracked.map((t) => t.remotePostId)).toEqual(["new_1"]);
  });

  it("removed targets cannot be republished and keep the post status honest", async () => {
    const store = setupSeededStore();
    const [seeded] = await store.listPostsWithTargets(1);
    const [yt, ig, fb] = ["youtube", "instagram", "facebook"].map((p) => seeded.targets.find((t) => t.platform === p)!);
    await store.updatePostTarget(yt.id, { status: "removed", removedAt: new Date() });
    await expect(retryPostTarget(seeded.id, "youtube")).rejects.toThrow(/removed/);
    await store.updatePostTarget(ig.id, { status: "removed", removedAt: new Date() });
    await store.updatePostTarget(fb.id, { status: "failed", errorMessage: "x" });
    const after = await executePostTargets(seeded.id);
    expect(after?.status).toBe("failed");
  });
});
