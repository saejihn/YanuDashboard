import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { LocalDemoStore } from "@/lib/store/local-demo";
import { setStoreForTesting } from "@/lib/store";
import {
  listCommentsForTarget,
  listUnifiedPosts,
  postCommentForTarget,
} from "@/lib/services/comments";

const tempDirs: string[] = [];

function setupDemoStore(): LocalDemoStore {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "yanu-cmt-"));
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

describe("comments service", () => {
  it("lists YanuDashboard posts alongside ephemeral remote posts", async () => {
    setupDemoStore();
    const res = await listUnifiedPosts(true);
    expect(res.posts.length).toBeGreaterThanOrEqual(1);
    expect(res.remotePosts.length).toBeGreaterThanOrEqual(1);
  });

  it("posts and lists comments by YanuDashboard postId across multiple platforms", async () => {
    const store = setupDemoStore();
    const [seeded] = await store.listPostsWithTargets();
    const result = await postCommentForTarget({
      postId: seeded.id,
      platforms: ["youtube", "instagram"],
      text: "Gear list pinned below",
    });

    expect(result.results).toHaveLength(2);
    expect(result.results.every((r) => r.supported && r.comment)).toBe(true);

    const comments = await listCommentsForTarget({ postId: seeded.id });
    expect(
      comments.comments.some(
        (c) => c.platform === "youtube" && c.text === "Gear list pinned below",
      ),
    ).toBe(true);
  });

  it("supports ephemeral (platform, remotePostId) commenting and returns honest unsupported status for TikTok", async () => {
    setupDemoStore();
    const ytRes = await postCommentForTarget({
      platform: "youtube",
      remotePostId: "yt_demo_ext_901",
      text: "Thanks for checking out the audio rig",
    });
    expect(ytRes.results[0]?.supported).toBe(true);
    expect(ytRes.results[0]?.comment?.text).toBe(
      "Thanks for checking out the audio rig",
    );

    const ttRes = await postCommentForTarget({
      platform: "tiktok",
      remotePostId: "tt_vid_444",
      text: "Hello TikTok",
    });
    expect(ttRes.results[0]?.supported).toBe(false);
    expect(ttRes.results[0]?.errorCode).toBe("UNSUPPORTED_BY_PLATFORM");
    expect(ttRes.results[0]?.externalUrl).toContain("tiktok.com");
  });

  it("refuses to comment on a video removed from its platform", async () => {
    const store = setupDemoStore();
    const [seeded] = await store.listPostsWithTargets();
    const yt = seeded.targets.find((t) => t.platform === "youtube")!;
    await store.updatePostTarget(yt.id, { status: "removed", removedAt: new Date() });
    const result = await postCommentForTarget({
      postId: seeded.id,
      platforms: ["youtube", "facebook"],
      text: "hello",
    });
    const ytResult = result.results.find((r) => r.platform === "youtube");
    expect(ytResult?.comment).toBeUndefined();
    expect(ytResult?.errorMessage).toMatch(/removed/i);
    expect(result.results.find((r) => r.platform === "facebook")?.comment).toBeDefined();
  });
});

