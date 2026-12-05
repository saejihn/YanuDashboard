import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { LocalDemoStore } from "@/lib/store/local-demo";
import { setStoreForTesting } from "@/lib/store";
import { deleteVideos, editVideo } from "@/lib/services/manage";
import { postCommentForTarget } from "@/lib/services/comments";
import { createDemoAdapter } from "@/lib/platforms/demo";
import type { PlatformAdapter } from "@/lib/platforms/types";
import type { Platform } from "@/lib/store/types";

const tempDirs: string[] = [];

function setupSeededStore(): LocalDemoStore {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "yanu-manage-"));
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

/** Demo adapters that record update/delete calls. */
function spies() {
  const calls: string[] = [];
  const adapterOverride = (platform: Platform): PlatformAdapter => {
    const demo = createDemoAdapter(platform);
    return {
      ...demo,
      updateVideo: async (a, id, patch) => {
        calls.push(`update:${platform}:${id}`);
        return demo.updateVideo!(a, id, patch);
      },
      deleteVideo: async (a, id) => {
        calls.push(`delete:${platform}:${id}`);
        return demo.deleteVideo!(a, id);
      },
    };
  };
  return { calls, opts: { adapterOverride } };
}

async function seeded(store: LocalDemoStore) {
  const [post] = await store.listPostsWithTargets(1);
  const byPlatform = (p: Platform) => post.targets.find((t) => t.platform === p)!;
  return { post, yt: byPlatform("youtube"), ig: byPlatform("instagram"), fb: byPlatform("facebook") };
}

describe("manage service", () => {
  it("editVideo on YouTube also updates the dashboard post", async () => {
    const store = setupSeededStore();
    const { post, yt } = await seeded(store);
    const { opts } = spies();
    const res = await editVideo(
      { platform: "youtube", remotePostId: yt.remotePostId!, patch: { title: "New title", description: "New desc" } },
      opts,
    );
    expect(res).toEqual({ ok: true });
    const after = await store.getPostWithTargets(post.id);
    expect(after?.title).toBe("New title");
    expect(after?.description).toBe("New desc");
  });

  it("editVideo on Instagram is unsupported and leaves the post alone", async () => {
    const store = setupSeededStore();
    const { post, ig } = await seeded(store);
    const res = await editVideo({ platform: "instagram", remotePostId: ig.remotePostId!, patch: { description: "x" } });
    expect(res).toMatchObject({ ok: false, unsupported: true });
    expect((await store.getPostWithTargets(post.id))?.description).toBe(post.description);
  });

  it("deleteVideos removes each platform's video and marks them removed", async () => {
    const store = setupSeededStore();
    const { post, yt, fb, ig } = await seeded(store);
    const { calls, opts } = spies();
    const results = await deleteVideos(
      { targets: [{ platform: "youtube", remotePostId: yt.remotePostId! }, { platform: "facebook", remotePostId: fb.remotePostId! }] },
      opts,
    );
    expect(results.every((r) => r.ok)).toBe(true);
    expect(calls).toHaveLength(2);
    let after = await store.getPostWithTargets(post.id);
    expect(after?.targets.filter((t) => t.status === "removed").map((t) => t.platform).sort()).toEqual(["facebook", "youtube"]);
    expect(after?.status).not.toBe("removed");
    await deleteVideos({ targets: [{ platform: "instagram", remotePostId: ig.remotePostId! }] }, opts);
    after = await store.getPostWithTargets(post.id);
    expect(after?.status).toBe("removed");
  });

  it("actions on removed targets are rejected without calling the platform", async () => {
    const store = setupSeededStore();
    const { post, yt } = await seeded(store);
    await store.updatePostTarget(yt.id, { status: "removed", removedAt: new Date() });
    const { calls, opts } = spies();
    const edit = await editVideo({ platform: "youtube", remotePostId: yt.remotePostId!, patch: { title: "x" } }, opts);
    expect(edit).toEqual({ ok: false, error: "This video was removed on YouTube" });
    const [del] = await deleteVideos({ targets: [{ platform: "youtube", remotePostId: yt.remotePostId! }] }, opts);
    expect(del).toMatchObject({ ok: false, error: "This video was removed on YouTube" });
    const comment = await postCommentForTarget({ postId: post.id, platforms: ["youtube"], text: "hi" });
    expect(comment.results[0].errorMessage).toMatch(/removed/);
    expect(calls).toEqual([]);
  });

  it("rejects removed tracked videos too", async () => {
    const store = setupSeededStore();
    await store.upsertTrackedVideos([
      { platform: "facebook", remotePostId: "ext_fb", title: "x", caption: "", remoteUrl: "u", thumbnailUrl: null, publishedAt: new Date() },
    ]);
    await store.updateTrackedVideo("facebook", "ext_fb", { status: "removed", removedAt: new Date() });
    const { calls, opts } = spies();
    const [del] = await deleteVideos({ targets: [{ platform: "facebook", remotePostId: "ext_fb" }] }, opts);
    expect(del).toMatchObject({ ok: false, error: "This video was removed on Facebook" });
    expect(calls).toEqual([]);
  });

  it("refuses IDs that are not a dashboard post or tracked video, without calling the platform", async () => {
    setupSeededStore();
    const { calls, opts } = spies();
    // e.g. a Facebook Page post or comment ID: the Page token could delete it.
    const [del] = await deleteVideos({ targets: [{ platform: "facebook", remotePostId: "123_page_post" }] }, opts);
    expect(del).toMatchObject({ ok: false, notFound: true });
    const edit = await editVideo({ platform: "facebook", remotePostId: "123_page_post", patch: { description: "x" } }, opts);
    expect(edit).toMatchObject({ ok: false, notFound: true });
    expect(calls).toEqual([]);
  });
});
