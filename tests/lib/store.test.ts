import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { LocalDemoStore } from "@/lib/store/local-demo";
import { decryptToken, encryptToken, generateApiKey } from "@/lib/crypto";

const tempDirs: string[] = [];

function createTempStore(): LocalDemoStore {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "yanu-store-"));
  tempDirs.push(dir);
  return new LocalDemoStore(path.join(dir, "store.json"), false);
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("LocalDemoStore", () => {
  it("upserts platform accounts with encrypted tokens and enforces unique platform+externalId", async () => {
    const store = createTempStore();
    const first = await store.upsertPlatformAccount({
      platform: "youtube",
      accountExternalId: "UC_123",
      displayName: "Yanu Studio",
      handle: "@yanustudio",
      avatarUrl: null,
      accessTokenEnc: encryptToken("tok-1"),
      refreshTokenEnc: encryptToken("ref-1"),
      tokenExpiresAt: new Date(Date.now() + 3600_000),
      scopes: ["https://www.googleapis.com/auth/youtube.upload"],
      metadata: {},
      status: "connected",
    });

    const updated = await store.upsertPlatformAccount({
      platform: "youtube",
      accountExternalId: "UC_123",
      displayName: "Yanu Studio Updated",
      handle: "@yanustudio",
      avatarUrl: null,
      accessTokenEnc: encryptToken("tok-2"),
      refreshTokenEnc: encryptToken("ref-2"),
      tokenExpiresAt: new Date(Date.now() + 7200_000),
      scopes: ["https://www.googleapis.com/auth/youtube.upload"],
      metadata: {},
      status: "connected",
    });

    expect(updated.id).toBe(first.id);
    expect(updated.displayName).toBe("Yanu Studio Updated");
    expect(decryptToken(updated.accessTokenEnc)).toBe("tok-2");

    const accounts = await store.listPlatformAccounts();
    expect(accounts).toHaveLength(1);
  });

  it("creates media asset, post with targets, updates target status, and lists newest-first", async () => {
    const store = createTempStore();
    const account = await store.upsertPlatformAccount({
      platform: "instagram",
      accountExternalId: "ig_1",
      displayName: "Yanu IG",
      handle: "@yanu",
      avatarUrl: null,
      accessTokenEnc: encryptToken("ig-tok"),
      refreshTokenEnc: null,
      tokenExpiresAt: null,
      scopes: ["instagram_content_publish"],
      metadata: { igUserId: "ig_1" },
      status: "connected",
    });

    const media = await store.createMediaAsset({
      filename: "morning-edit.mp4",
      mimeType: "video/mp4",
      sizeBytes: 4_200_000,
      durationSec: 28,
      width: 1080,
      height: 1920,
      storageKey: "reels/morning-edit.mp4",
      publicUrl: "https://cdn.example.com/reels/morning-edit.mp4",
      thumbnailUrl: null,
    });

    const created = await store.createPostWithTargets(
      {
        mediaAssetId: media.id,
        title: "Morning setup",
        description: "Quick studio tour",
        hashtags: ["reels", "setup"],
        platformOverrides: {},
        source: "web",
        status: "publishing",
      },
      [
        {
          platform: "instagram",
          platformAccountId: account.id,
          status: "processing",
          remotePostId: "container_99",
          remoteUrl: null,
          errorMessage: null,
        },
      ],
    );

    expect(created.targets).toHaveLength(1);
    const updatedTarget = await store.updatePostTarget(created.targets[0].id, {
      status: "published",
      remotePostId: "ig_media_55",
      remoteUrl: "https://instagram.com/reel/ig_media_55",
      publishedAt: new Date(),
    });
    expect(updatedTarget?.status).toBe("published");

    await store.updatePostStatus(created.id, "published");
    const fetched = await store.getPostWithTargets(created.id);
    expect(fetched?.status).toBe("published");
    expect(fetched?.media?.filename).toBe("morning-edit.mp4");
  });

  it("creates, authenticates, and revokes scoped API keys", async () => {
    const store = createTempStore();
    const generated = generateApiKey();
    const saved = await store.createApiKey({
      name: "Claude Desktop",
      keyPrefix: generated.prefix,
      keyHash: generated.hash,
      scopes: ["posts:read", "posts:write"],
    });

    const found = await store.findActiveApiKeyByRaw(generated.raw);
    expect(found?.id).toBe(saved.id);
    expect(found?.scopes).toEqual(["posts:read", "posts:write"]);

    await store.revokeApiKey(saved.id);
    const afterRevoke = await store.findActiveApiKeyByRaw(generated.raw);
    expect(afterRevoke).toBeNull();
  });

  async function seedPost(store: LocalDemoStore, platforms: Array<"youtube" | "facebook" | "tiktok">) {
    const media = await store.createMediaAsset({
      filename: "a.mp4", mimeType: "video/mp4", sizeBytes: 1, durationSec: 1,
      width: 1080, height: 1920, storageKey: null, publicUrl: "https://x/a.mp4", thumbnailUrl: null,
    });
    return store.createPostWithTargets(
      { mediaAssetId: media.id, title: "t", description: "d", hashtags: [], platformOverrides: {}, source: "web", status: "published", firstComment: "hi" },
      platforms.map((platform) => ({
        platform, platformAccountId: null, status: "published" as const, remotePostId: `${platform}-1`,
        remoteUrl: null, errorMessage: null, firstCommentStatus: "pending" as const,
      })),
    );
  }

  it("claimFirstComment succeeds once, and again only after the target failed", async () => {
    const store = createTempStore();
    const post = await seedPost(store, ["youtube"]);
    const id = post.targets[0].id;
    expect(post.firstComment).toBe("hi");
    expect(await store.claimFirstComment(id)).toBe(true);
    expect(await store.claimFirstComment(id)).toBe(false);
    await store.updatePostTarget(id, { firstCommentStatus: "failed", firstCommentError: "x" });
    expect(await store.claimFirstComment(id)).toBe(true);
  });

  it("upsertTrackedVideos dedupes by platform+remote id and never resurrects removed videos", async () => {
    const store = createTempStore();
    const base = { platform: "youtube" as const, remotePostId: "v1", caption: "", remoteUrl: "u", thumbnailUrl: null, publishedAt: new Date("2026-12-01") };
    await store.upsertTrackedVideos([{ ...base, title: "old" }]);
    await store.upsertTrackedVideos([{ ...base, title: "new" }]);
    let all = await store.listTrackedVideos({ includeRemoved: true });
    expect(all).toHaveLength(1);
    expect(all[0].title).toBe("new");
    expect(all[0].status).toBe("live");
    await store.updateTrackedVideo("youtube", "v1", { status: "removed", removedAt: new Date() });
    await store.upsertTrackedVideos([{ ...base, title: "again" }]);
    all = await store.listTrackedVideos({ includeRemoved: true });
    expect(all[0].status).toBe("removed");
    expect(await store.listTrackedVideos()).toHaveLength(0);
  });

  it("metric snapshots upsert per platform+subject+day and prune earlier days", async () => {
    const store = createTempStore();
    await store.upsertMetricSnapshots([{ platform: "youtube", subject: "v1", day: "2026-11-30", views: 1 }]);
    await store.upsertMetricSnapshots([{ platform: "youtube", subject: "v1", day: "2026-12-02", views: 5 }]);
    await store.upsertMetricSnapshots([{ platform: "youtube", subject: "v1", day: "2026-12-02", views: 7 }]);
    let snaps = await store.listMetricSnapshots("2026-01-01");
    expect(snaps).toHaveLength(2);
    expect(snaps.find((s) => s.day === "2026-12-02")?.views).toBe(7);
    expect(await store.pruneMetricSnapshots("2026-12-01")).toBe(1);
    snaps = await store.listMetricSnapshots("2026-01-01");
    expect(snaps.map((s) => s.day)).toEqual(["2026-12-02"]);
  });

  it("latest metrics upsert per platform+subject", async () => {
    const store = createTempStore();
    const at = new Date();
    await store.upsertLatestMetrics([{ platform: "facebook", subject: "account", views: 1, fetchedAt: at }]);
    await store.upsertLatestMetrics([{ platform: "facebook", subject: "account", views: 9, fetchedAt: at }]);
    const rows = await store.listLatestMetrics();
    expect(rows).toHaveLength(1);
    expect(rows[0].views).toBe(9);
  });

  it("clearRemoved deletes fully removed posts (ignoring tiktok) and removed tracked videos", async () => {
    const store = createTempStore();
    const gone = await seedPost(store, ["youtube", "facebook", "tiktok"]);
    const kept = await seedPost(store, ["youtube", "facebook"]);
    for (const t of gone.targets.filter((t) => t.platform !== "tiktok")) {
      await store.updatePostTarget(t.id, { status: "removed", removedAt: new Date() });
    }
    await store.updatePostTarget(kept.targets[0].id, { status: "removed", removedAt: new Date() });
    await store.upsertTrackedVideos([{ platform: "facebook", remotePostId: "f9", title: "x", caption: "", remoteUrl: "u", thumbnailUrl: null, publishedAt: new Date() }]);
    await store.updateTrackedVideo("facebook", "f9", { status: "removed", removedAt: new Date() });
    expect(await store.clearRemoved()).toEqual({ posts: 1, trackedVideos: 1 });
    expect(await store.getPostWithTargets(gone.id)).toBeNull();
    expect(await store.getPostWithTargets(kept.id)).not.toBeNull();
  });

  it("updatePost changes title and description", async () => {
    const store = createTempStore();
    const post = await seedPost(store, ["youtube"]);
    await store.updatePost(post.id, { title: "T2", description: "D2" });
    const after = await store.getPostWithTargets(post.id);
    expect(after?.title).toBe("T2");
    expect(after?.description).toBe("D2");
  });
});
