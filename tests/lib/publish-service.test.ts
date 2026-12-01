import { afterEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { LocalDemoStore } from "@/lib/store/local-demo";
import { setStoreForTesting } from "@/lib/store";
import {
  createAndStartPublish,
  executePostTargets,
  pollAndAdvancePostStatus,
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
});
