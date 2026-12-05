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
  processDueScheduledTargets,
} from "@/lib/services/publish";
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
});
