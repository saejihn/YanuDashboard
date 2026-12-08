import { afterEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { LocalDemoStore } from "@/lib/store/local-demo";
import { setStoreForTesting } from "@/lib/store";
import {
  advanceProcessingPosts,
  createAndStartPublish,
  executePostTargets,
  pollAndAdvancePostStatus,
  postPendingFirstComments,
  processDueScheduledTargets,
  retryFirstComment,
  deleteScheduledPost,
} from "@/lib/services/publish";
import { createDemoAdapter } from "@/lib/platforms/demo";
import type { PlatformAdapter } from "@/lib/platforms/types";
import type { Platform } from "@/lib/store/types";

const tempDirs: string[] = [];

function setupDemoStore(): LocalDemoStore {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "yanu-pub-"));
  tempDirs.push(dir);
  const store = new LocalDemoStore(path.join(dir, "store.json"), true);
  setStoreForTesting(store);
  return store;
}

afterEach(() => {
  setStoreForTesting(null);
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("publish service", () => {
  it("marks post partial_failure when one platform fails while others publish", async () => {
    const store = setupDemoStore();
    const media = await store.createMediaAsset({
      filename: "clip.mp4",
      mimeType: "video/mp4",
      sizeBytes: 2048,
      durationSec: 15,
      width: 1080,
      height: 1920,
      storageKey: "reels/clip.mp4",
      publicUrl: "https://cdn.example.com/reels/clip.mp4",
      thumbnailUrl: null,
    });

    const failingFb: Partial<PlatformAdapter> = {
      platform: "facebook",
      publishReel: async () => ({
        status: "failed",
        remotePostId: null,
        remoteUrl: null,
        errorMessage: "Meta token expired",
      }),
    };

    const created = await createAndStartPublish({
      mediaAssetId: media.id,
      title: "Studio check",
      description: "Testing partial failure",
      hashtags: ["reels"],
      platforms: ["youtube", "facebook"],
      source: "web",
    });

    const finished = await executePostTargets(created.id, {
      adapterOverride: (platform: Platform) =>
        platform === "facebook" ? (failingFb as PlatformAdapter) : undefined,
    });

    expect(finished?.status).toBe("partial_failure");
    expect(finished?.targets.find((t) => t.platform === "youtube")?.status).toBe(
      "published",
    );
    expect(finished?.targets.find((t) => t.platform === "facebook")?.status).toBe(
      "failed",
    );
  });

  it("pollAndAdvancePostStatus idempotently completes Instagram processing container and cleans up staged media", async () => {
    const store = setupDemoStore();
    const media = await store.createMediaAsset({
      filename: "ig-reel.mp4",
      mimeType: "video/mp4",
      sizeBytes: 4096,
      durationSec: 25,
      width: 1080,
      height: 1920,
      storageKey: "reels/ig-reel.mp4",
      publicUrl: "https://cdn.example.com/reels/ig-reel.mp4",
      thumbnailUrl: null,
    });

    const cleanupSpy = vi.fn(async () => {});

    const created = await createAndStartPublish({
      mediaAssetId: media.id,
      title: "IG container test",
      description: "Testing poll completion",
      hashtags: ["reels"],
      platforms: ["instagram", "youtube"],
      source: "mcp",
    });

    const afterExec = await executePostTargets(created.id, {
      onCleanupMedia: cleanupSpy,
    });
    // Instagram starts in "processing", so media must NOT be cleaned up yet
    expect(afterExec?.status).toBe("publishing");
    expect(afterExec?.targets.find((t) => t.platform === "instagram")?.status).toBe(
      "processing",
    );
    expect(cleanupSpy).not.toHaveBeenCalled();

    // First poll advances Instagram container to published and triggers staged media cleanup
    const afterPoll = await pollAndAdvancePostStatus(created.id, {
      onCleanupMedia: cleanupSpy,
    });
    expect(afterPoll?.status).toBe("published");
    expect(afterPoll?.targets.find((t) => t.platform === "instagram")?.status).toBe(
      "published",
    );
    expect(cleanupSpy).toHaveBeenCalledWith("reels/ig-reel.mp4");

    // Second poll is idempotent (no duplicate cleanup)
    const afterSecondPoll = await pollAndAdvancePostStatus(created.id, {
      onCleanupMedia: cleanupSpy,
    });
    expect(afterSecondPoll?.status).toBe("published");
    expect(cleanupSpy).toHaveBeenCalledTimes(1);
  });

  it("advanceProcessingPosts finishes Instagram containers nobody polled", async () => {
    const store = setupDemoStore();
    const media = await store.createMediaAsset({
      filename: "cron.mp4",
      mimeType: "video/mp4",
      sizeBytes: 1024,
      durationSec: 10,
      width: 1080,
      height: 1920,
      storageKey: "reels/cron.mp4",
      publicUrl: "https://cdn.example.com/reels/cron.mp4",
      thumbnailUrl: null,
    });
    const created = await createAndStartPublish({
      mediaAssetId: media.id,
      title: "Cron advance",
      description: "",
      hashtags: [],
      platforms: ["instagram"],
      source: "mcp",
    });
    await executePostTargets(created.id, { onCleanupMedia: async () => {} });

    const advanced = await advanceProcessingPosts({ onCleanupMedia: async () => {} });
    expect(advanced).toEqual([created.id]);
    const after = await store.getPostWithTargets(created.id);
    expect(after?.targets[0].status).toBe("published");
    expect(await advanceProcessingPosts()).toEqual([]);
  });

  it("supports per-platform scheduling, retains staged media until due, and dispatches due targets", async () => {
    const store = setupDemoStore();
    const media = await store.createMediaAsset({
      filename: "scheduled-reel.mp4",
      mimeType: "video/mp4",
      sizeBytes: 8192,
      durationSec: 20,
      width: 1080,
      height: 1920,
      storageKey: "reels/scheduled-reel.mp4",
      publicUrl: "https://cdn.example.com/reels/scheduled-reel.mp4",
      thumbnailUrl: null,
    });

    const cleanupSpy = vi.fn(async () => {});
    const inOneHour = new Date(Date.now() + 60 * 60 * 1000);
    const inTwoHours = new Date(Date.now() + 2 * 60 * 60 * 1000);

    // YouTube publishes immediately (null), Facebook at +1h, Instagram at +2h
    const created = await createAndStartPublish({
      mediaAssetId: media.id,
      title: "Staggered launch",
      description: "Different times per platform",
      hashtags: ["reels"],
      platforms: ["youtube", "facebook", "instagram"],
      scheduledByPlatform: {
        youtube: null,
        facebook: inOneHour.toISOString(),
        instagram: inTwoHours.toISOString(),
      },
      source: "web",
    });

    const afterImmediate = await executePostTargets(created.id, {
      onCleanupMedia: cleanupSpy,
    });
    expect(afterImmediate?.status).toBe("scheduled");
    expect(
      afterImmediate?.targets.find((t) => t.platform === "youtube")?.status,
    ).toBe("published");
    expect(
      afterImmediate?.targets.find((t) => t.platform === "facebook")?.status,
    ).toBe("scheduled");
    expect(
      afterImmediate?.targets.find((t) => t.platform === "instagram")?.status,
    ).toBe("scheduled");
    // Staged media must NOT be cleaned up while targets are still scheduled
    expect(cleanupSpy).not.toHaveBeenCalled();

    // Advance clock to +1h 5m: Facebook becomes due, Instagram stays scheduled
    const firstBatch = await processDueScheduledTargets({
      now: new Date(inOneHour.getTime() + 5 * 60 * 1000),
      onCleanupMedia: cleanupSpy,
    });
    expect(firstBatch.processedTargetCount).toBe(1);
    const afterFb = await store.getPostWithTargets(created.id);
    expect(afterFb?.targets.find((t) => t.platform === "facebook")?.status).toBe(
      "published",
    );
    expect(afterFb?.targets.find((t) => t.platform === "instagram")?.status).toBe(
      "scheduled",
    );
    expect(afterFb?.status).toBe("scheduled");
    expect(cleanupSpy).not.toHaveBeenCalled();

    // Advance clock to +2h 5m: Instagram becomes due, then poll finishes IG and cleans up media
    const secondBatch = await processDueScheduledTargets({
      now: new Date(inTwoHours.getTime() + 5 * 60 * 1000),
      onCleanupMedia: cleanupSpy,
    });
    expect(secondBatch.processedTargetCount).toBe(1);
    const afterPoll = await pollAndAdvancePostStatus(created.id, {
      onCleanupMedia: cleanupSpy,
    });
    expect(afterPoll?.status).toBe("published");
    expect(cleanupSpy).toHaveBeenCalledWith("reels/scheduled-reel.mp4");
  });

  it("supports unified scheduledAt across all selected platforms", async () => {
    const store = setupDemoStore();
    const media = await store.createMediaAsset({
      filename: "unified-schedule.mp4",
      mimeType: "video/mp4",
      sizeBytes: 4096,
      durationSec: 12,
      width: 1080,
      height: 1920,
      storageKey: null,
      publicUrl: "https://cdn.example.com/reels/unified.mp4",
      thumbnailUrl: null,
    });

    const futureIso = new Date(Date.now() + 90 * 60 * 1000).toISOString();
    const created = await createAndStartPublish({
      mediaAssetId: media.id,
      title: "Unified launch",
      description: "All platforms at once",
      hashtags: ["shorts"],
      platforms: ["youtube", "facebook"],
      scheduledAt: futureIso,
      source: "mcp",
    });

    expect(created.status).toBe("scheduled");
    expect(created.targets.every((t) => t.status === "scheduled")).toBe(true);
    expect(
      created.targets.every(
        (t) => t.scheduledAt?.toISOString() === futureIso,
      ),
    ).toBe(true);
  });

  describe("deleteScheduledPost", () => {
    async function scheduled(store: LocalDemoStore, storageKey: string | null = "reels/sched.mp4") {
      const media = await store.createMediaAsset({
        filename: "s.mp4", mimeType: "video/mp4", sizeBytes: 1, durationSec: 5, width: 1080, height: 1920,
        storageKey, publicUrl: "https://cdn.example.com/s.mp4", thumbnailUrl: null,
      });
      return createAndStartPublish({
        mediaAssetId: media.id, title: "Later", description: "", hashtags: [], platforms: ["youtube", "facebook"],
        scheduledAt: new Date(Date.now() + 3_600_000).toISOString(),
      });
    }

    it("deletes a post whose targets are all still scheduled, and its staged video", async () => {
      const store = setupDemoStore();
      const post = await scheduled(store);
      const cleaned: string[] = [];
      await deleteScheduledPost(post.id, { onCleanupMedia: async (k) => void cleaned.push(k) });
      expect(await store.getPostWithTargets(post.id)).toBeNull();
      expect(cleaned).toEqual(["reels/sched.mp4"]);
    });

    it("refuses once any platform has started publishing, and keeps the post", async () => {
      const store = setupDemoStore();
      const post = await scheduled(store);
      await store.updatePostTarget(post.targets[0].id, { status: "pending" });
      await expect(deleteScheduledPost(post.id)).rejects.toThrow(/already started/i);
      expect(await store.getPostWithTargets(post.id)).not.toBeNull();
    });

    it("keeps the staged video when another post still needs it", async () => {
      const store = setupDemoStore();
      const keep = await scheduled(store);
      const dup = await createAndStartPublish({
        mediaAssetId: keep.mediaAssetId, title: "Dup", description: "", hashtags: [], platforms: ["youtube"],
        scheduledAt: new Date(Date.now() + 3_600_000).toISOString(),
      });
      const cleaned: string[] = [];
      await deleteScheduledPost(dup.id, { onCleanupMedia: async (k) => void cleaned.push(k) });
      expect(cleaned).toEqual([]);
      expect((await store.getMediaAsset(keep.mediaAssetId))?.cleanedUpAt).toBeNull();
    });

    it("does not free the video when a post publishes while another using it is still scheduled", async () => {
      const store = setupDemoStore();
      const later = await scheduled(store);
      const now = await createAndStartPublish({
        mediaAssetId: later.mediaAssetId, title: "Now", description: "", hashtags: [], platforms: ["youtube"],
      });
      const cleaned: string[] = [];
      const done = await executePostTargets(now.id, { onCleanupMedia: async (k) => void cleaned.push(k) });
      expect(done?.targets.every((t) => t.status === "published")).toBe(true);
      expect(cleaned).toEqual([]);
    });

    it("refuses to create a post from a video that was already cleaned up", async () => {
      const store = setupDemoStore();
      const post = await scheduled(store);
      await store.markMediaAssetCleanedUp(post.mediaAssetId);
      await expect(
        createAndStartPublish({
          mediaAssetId: post.mediaAssetId, title: "Again", description: "", hashtags: [], platforms: ["youtube"],
        }),
      ).rejects.toThrow(/upload the video again/i);
    });

    it("reports a missing post", async () => {
      setupDemoStore();
      await expect(deleteScheduledPost("00000000-0000-0000-0000-000000000000")).rejects.toThrow(/not found/i);
    });
  });

  it("hard-blocks publishing to an account marked Never post in metadata.blockedAccountIds", async () => {
    const store = setupDemoStore();
    const fb = await store.getPlatformAccount("facebook");
    expect(fb).not.toBeNull();

    // Mark the active Facebook account as blocked ("Never post")
    await store.upsertPlatformAccount({
      platform: "facebook",
      accountExternalId: fb!.accountExternalId,
      displayName: fb!.displayName,
      handle: fb!.handle,
      avatarUrl: fb!.avatarUrl,
      accessTokenEnc: fb!.accessTokenEnc,
      refreshTokenEnc: fb!.refreshTokenEnc,
      tokenExpiresAt: fb!.tokenExpiresAt,
      scopes: fb!.scopes,
      metadata: {
        ...fb!.metadata,
        blockedAccountIds: [fb!.accountExternalId],
      },
      status: "connected",
    });

    const media = await store.createMediaAsset({
      filename: "guard-test.mp4",
      mimeType: "video/mp4",
      sizeBytes: 1024,
      durationSec: 10,
      width: 1080,
      height: 1920,
      storageKey: null,
      publicUrl: "https://cdn.example.com/reels/guard.mp4",
      thumbnailUrl: null,
    });

    const publishSpy = vi.fn();
    const created = await createAndStartPublish({
      mediaAssetId: media.id,
      title: "Guard check",
      description: "Must not post to blocked main account",
      hashtags: ["reels"],
      platforms: ["facebook"],
      source: "web",
    });

    const finished = await executePostTargets(created.id, {
      adapterOverride: () =>
        ({
          platform: "facebook",
          publishReel: publishSpy,
        }) as unknown as PlatformAdapter,
    });

    expect(publishSpy).not.toHaveBeenCalled();
    expect(finished?.status).toBe("failed");
    expect(finished?.targets[0].errorMessage).toContain("Never post");
  });

  describe("first comment", () => {
    async function stageMedia(store: LocalDemoStore) {
      return store.createMediaAsset({
        filename: "fc.mp4",
        mimeType: "video/mp4",
        sizeBytes: 1024,
        durationSec: 10,
        width: 1080,
        height: 1920,
        storageKey: null,
        publicUrl: "https://cdn.example.com/reels/fc.mp4",
        thumbnailUrl: null,
      });
    }

    /** Demo adapters with postComment spied (optionally failing first). */
    function spyAdapters(failFirst = false) {
      const calls: Array<{ platform: Platform; remotePostId: string; text: string }> = [];
      let failNext = failFirst;
      const cache = new Map<Platform, PlatformAdapter>();
      const override = (platform: Platform) => {
        if (!cache.has(platform)) {
          const demo = createDemoAdapter(platform);
          cache.set(platform, {
            ...demo,
            postComment: async (account, remotePostId, text) => {
              calls.push({ platform, remotePostId, text });
              await new Promise((r) => setTimeout(r, 20)); // like a real network call
              if (failNext) {
                failNext = false;
                return { supported: true, errorCode: "API_ERROR", errorMessage: "Comments are turned off" };
              }
              return demo.postComment(account, remotePostId, text);
            },
          });
        }
        return cache.get(platform);
      };
      return { calls, opts: { adapterOverride: override, onCleanupMedia: async () => {} } };
    }

    it("posts the first comment once on each published platform", async () => {
      const store = setupDemoStore();
      const media = await stageMedia(store);
      const { calls, opts } = spyAdapters();
      const created = await createAndStartPublish({
        mediaAssetId: media.id, description: "", hashtags: [],
        platforms: ["youtube", "facebook"], firstComment: "  Pin me  ",
      });
      const done = await executePostTargets(created.id, opts);
      expect(done?.firstComment).toBe("Pin me");
      for (const t of done!.targets) {
        expect(t.firstCommentStatus).toBe("posted");
        expect(t.firstCommentId).toBeTruthy();
      }
      expect(calls.map((c) => c.platform).sort()).toEqual(["facebook", "youtube"]);
      expect(calls.every((c) => c.text === "Pin me")).toBe(true);
      await postPendingFirstComments(created.id, opts);
      expect(calls).toHaveLength(2);
    });

    it("waits for Instagram to finish processing before commenting", async () => {
      const store = setupDemoStore();
      const media = await stageMedia(store);
      const { calls, opts } = spyAdapters();
      const created = await createAndStartPublish({
        mediaAssetId: media.id, description: "", hashtags: [], platforms: ["instagram"], firstComment: "hi",
      });
      const afterExec = await executePostTargets(created.id, opts);
      expect(afterExec?.targets[0].status).toBe("processing");
      expect(afterExec?.targets[0].firstCommentStatus).toBe("pending");
      expect(calls).toHaveLength(0);
      const afterPoll = await pollAndAdvancePostStatus(created.id, opts);
      expect(afterPoll?.targets[0].firstCommentStatus).toBe("posted");
      expect(calls).toHaveLength(1);
    });

    it("first comment is posted once under concurrent advancement", async () => {
      const store = setupDemoStore();
      const media = await stageMedia(store);
      const { calls, opts } = spyAdapters();
      const created = await createAndStartPublish({
        mediaAssetId: media.id, description: "", hashtags: [], platforms: ["instagram"], firstComment: "hi",
      });
      await executePostTargets(created.id, opts);
      await Promise.all([pollAndAdvancePostStatus(created.id, opts), advanceProcessingPosts(opts)]);
      expect(calls.filter((c) => c.platform === "instagram")).toHaveLength(1);
    });

    it("a failed first comment keeps the video published and can be retried", async () => {
      const store = setupDemoStore();
      const media = await stageMedia(store);
      const { calls, opts } = spyAdapters(true);
      const created = await createAndStartPublish({
        mediaAssetId: media.id, description: "", hashtags: [], platforms: ["youtube"], firstComment: "hi",
      });
      const done = await executePostTargets(created.id, opts);
      expect(done?.status).toBe("published");
      expect(done?.targets[0].firstCommentStatus).toBe("failed");
      expect(done?.targets[0].firstCommentError).toContain("Comments are turned off");
      const retried = await retryFirstComment(created.id, "youtube", opts);
      expect(retried?.targets[0].firstCommentStatus).toBe("posted");
      expect(calls).toHaveLength(2);
    });

    it("two retries at once post the comment only once", async () => {
      const store = setupDemoStore();
      const media = await stageMedia(store);
      const { calls, opts } = spyAdapters(true);
      const created = await createAndStartPublish({
        mediaAssetId: media.id, description: "", hashtags: [], platforms: ["youtube"], firstComment: "hi",
      });
      await executePostTargets(created.id, opts);
      // Reproduce the race: the second retry read "failed", but its write lands while the first is posting.
      const realUpdate = store.updatePostTarget.bind(store);
      let pendingWrites = 0;
      store.updatePostTarget = async (id, patch) => {
        if (patch.firstCommentStatus === "pending" && ++pendingWrites === 2) {
          await new Promise((r) => setTimeout(r, 10));
        }
        return realUpdate(id, patch);
      };
      await Promise.allSettled([
        retryFirstComment(created.id, "youtube", opts),
        retryFirstComment(created.id, "youtube", opts),
      ]);
      store.updatePostTarget = realUpdate;
      // One failed attempt at publish, then exactly one successful retry.
      expect(calls).toHaveLength(2);
      const after = await store.getPostWithTargets(created.id);
      expect(after?.targets[0].firstCommentStatus).toBe("posted");
    });

    it("a first comment stuck in posting can be retried once it is stale, not before", async () => {
      const store = setupDemoStore();
      const media = await stageMedia(store);
      const { calls, opts } = spyAdapters(true);
      const created = await createAndStartPublish({
        mediaAssetId: media.id, description: "", hashtags: [], platforms: ["youtube"], firstComment: "hi",
      });
      const done = await executePostTargets(created.id, opts);
      // Simulate a crash right after the claim.
      await store.updatePostTarget(done!.targets[0].id, { firstCommentStatus: "posting" });
      await expect(retryFirstComment(created.id, "youtube", opts)).rejects.toThrow(/retry/i);

      vi.useFakeTimers({ toFake: ["Date"] });
      try {
        vi.setSystemTime(Date.now() + 6 * 60_000);
        const retried = await retryFirstComment(created.id, "youtube", opts);
        expect(retried?.targets[0].firstCommentStatus).toBe("posted");
        expect(calls).toHaveLength(2);
      } finally {
        vi.useRealTimers();
      }
    });

    it("does nothing when no first comment was given", async () => {
      const store = setupDemoStore();
      const media = await stageMedia(store);
      const { calls, opts } = spyAdapters();
      const created = await createAndStartPublish({
        mediaAssetId: media.id, description: "", hashtags: [], platforms: ["youtube", "facebook"],
      });
      const done = await executePostTargets(created.id, opts);
      expect(done?.targets.every((t) => t.firstCommentStatus === "none")).toBe(true);
      expect(calls).toHaveLength(0);
    });

    it("rejects a first comment over 2200 characters", async () => {
      const store = setupDemoStore();
      const media = await stageMedia(store);
      await expect(
        createAndStartPublish({
          mediaAssetId: media.id, description: "", hashtags: [], platforms: ["youtube"], firstComment: "x".repeat(2201),
        }),
      ).rejects.toThrow(/2200/);
    });
  });
});
