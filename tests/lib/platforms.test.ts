import { afterEach, describe, expect, it, vi } from "vitest";
import { encryptToken } from "@/lib/crypto";
import { formatPostForPlatform } from "@/lib/platforms/formatter";
import { youtubeAdapter } from "@/lib/platforms/youtube";
import { instagramAdapter } from "@/lib/platforms/instagram";
import { facebookAdapter } from "@/lib/platforms/facebook";
import { tiktokAdapter } from "@/lib/platforms/tiktok";
import { createDemoAdapter } from "@/lib/platforms/demo";
import type { MediaAssetRecord, PlatformAccountRecord } from "@/lib/store/types";

const sampleMedia: MediaAssetRecord = {
  id: "media_1",
  filename: "reel.mp4",
  mimeType: "video/mp4",
  sizeBytes: 1024,
  durationSec: 20,
  width: 1080,
  height: 1920,
  storageKey: "reels/reel.mp4",
  publicUrl: "https://cdn.example.com/reels/reel.mp4",
  thumbnailUrl: null,
  cleanedUpAt: null,
  createdAt: new Date(),
};

function makeAccount(
  platform: PlatformAccountRecord["platform"],
  metadata: Record<string, unknown> = {},
): PlatformAccountRecord {
  return {
    id: `acc_${platform}`,
    platform,
    accountExternalId: `ext_${platform}`,
    displayName: "Yanu Studio",
    handle: "@yanu",
    avatarUrl: null,
    accessTokenEnc: encryptToken("access-token-123"),
    refreshTokenEnc: encryptToken("refresh-token-456"),
    tokenExpiresAt: new Date(Date.now() + 3600_000),
    scopes: [],
    metadata,
    status: "connected",
    createdAt: new Date(),
    updatedAt: new Date(),
  };
}

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
  vi.restoreAllMocks();
});

describe("platform adapters", () => {
  it("YouTube adapter streams media from publicUrl via resumable upload and posts comments", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === sampleMedia.publicUrl) {
        return new Response(new Uint8Array([1, 2, 3, 4]), {
          status: 200,
          headers: { "content-type": "video/mp4" },
        });
      }
      if (url.includes("upload/youtube/v3/videos") && init?.method === "POST") {
        return new Response(null, {
          status: 200,
          headers: { location: "https://upload.youtube.test/session/abc" },
        });
      }
      if (url === "https://upload.youtube.test/session/abc" && init?.method === "PUT") {
        return Response.json({ id: "yt_video_777" });
      }
      if (url.includes("youtube/v3/commentThreads") && init?.method === "POST") {
        return Response.json({
          id: "yt_thread_1",
          snippet: {
            topLevelComment: {
              id: "yt_comment_1",
              snippet: {
                authorDisplayName: "Yanu Studio",
                textDisplay: "Thanks for watching",
                publishedAt: "2026-12-02T00:00:00Z",
              },
            },
          },
        });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const formatted = formatPostForPlatform("youtube", {
      title: "Studio rig",
      description: "Quick breakdown",
      hashtags: ["shorts"],
    });
    const pub = await youtubeAdapter.publishReel(
      makeAccount("youtube"),
      sampleMedia,
      formatted,
    );
    expect(pub.status).toBe("published");
    expect(pub.remotePostId).toBe("yt_video_777");
    expect(pub.remoteUrl).toBe("https://youtube.com/shorts/yt_video_777");

    const comment = await youtubeAdapter.postComment(
      makeAccount("youtube"),
      "yt_video_777",
      "Thanks for watching",
    );
    expect(comment.supported).toBe(true);
    expect(comment.comment?.id).toBe("yt_comment_1");
  });

  it("Instagram adapter creates REELS container, polls IN_PROGRESS -> FINISHED, and publishes", async () => {
    let statusCalls = 0;
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/ig_100/media") && !url.includes("media_publish") && init?.method === "POST") {
        return Response.json({ id: "container_55" });
      }
      if (url.includes("/container_55")) {
        statusCalls++;
        return Response.json({
          status_code: statusCalls === 1 ? "IN_PROGRESS" : "FINISHED",
        });
      }
      if (url.includes("/ig_100/media_publish") && init?.method === "POST") {
        return Response.json({ id: "ig_media_888" });
      }
      if (url.includes("/ig_media_888?fields=permalink")) {
        return Response.json({
          id: "ig_media_888",
          permalink: "https://www.instagram.com/reel/ig_media_888/",
        });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const acc = makeAccount("instagram", { igUserId: "ig_100" });
    const formatted = formatPostForPlatform("instagram", {
      description: "IG reel",
      hashtags: ["reels"],
    });

    const initial = await instagramAdapter.publishReel(acc, sampleMedia, formatted);
    expect(initial.status).toBe("processing");
    expect(initial.remotePostId).toBe("container_55");

    const firstPoll = await instagramAdapter.checkPublishStatus!(acc, "container_55");
    expect(firstPoll.status).toBe("processing");

    const secondPoll = await instagramAdapter.checkPublishStatus!(acc, "container_55");
    expect(secondPoll.status).toBe("published");
    expect(secondPoll.remotePostId).toBe("ig_media_888");
    expect(secondPoll.remoteUrl).toBe("https://www.instagram.com/reel/ig_media_888/");
  });

  it("Facebook adapter initializes Reels upload session and posts comments", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/fb_page_1/video_reels") && init?.method === "POST") {
        const body = String(init.body ?? "");
        if (body.includes("upload_phase=start")) {
          return Response.json({
            video_id: "fb_vid_44",
            upload_url: "https://rupload.facebook.test/video/fb_vid_44",
          });
        }
        if (body.includes("upload_phase=finish")) {
          return Response.json({ success: true });
        }
      }
      if (url === "https://rupload.facebook.test/video/fb_vid_44") {
        return Response.json({ success: true });
      }
      if (url.includes("/fb_vid_44/comments") && init?.method === "POST") {
        return Response.json({ id: "fb_comment_9" });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const acc = makeAccount("facebook", { pageId: "fb_page_1" });
    const formatted = formatPostForPlatform("facebook", {
      description: "FB reel",
      hashtags: ["reels"],
    });

    const pub = await facebookAdapter.publishReel(acc, sampleMedia, formatted);
    expect(pub.status).toBe("published");
    expect(pub.remotePostId).toBe("fb_vid_44");

    const comment = await facebookAdapter.postComment(acc, "fb_vid_44", "Hello FB");
    expect(comment.supported).toBe(true);
    expect(comment.comment?.id).toBe("fb_comment_9");
  });

  it("TikTok adapter sends unaudited uploads to inbox_draft and returns UNSUPPORTED_BY_PLATFORM on postComment", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === sampleMedia.publicUrl) {
        return new Response(new Uint8Array([9, 8, 7, 6]), { status: 200 });
      }
      if (url.includes("post/publish/inbox/video/init") && init?.method === "POST") {
        return Response.json({
          data: {
            publish_id: "tt_pub_99",
            upload_url: "https://open-upload.tiktok.test/put/tt_pub_99",
          },
          error: { code: "ok" },
        });
      }
      if (url === "https://open-upload.tiktok.test/put/tt_pub_99" && init?.method === "PUT") {
        return new Response(null, { status: 201 });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const acc = makeAccount("tiktok", { publishMode: "inbox_draft" });
    const formatted = formatPostForPlatform("tiktok", {
      description: "TikTok draft",
      hashtags: ["fyp"],
    });

    const pub = await tiktokAdapter.publishReel(acc, sampleMedia, formatted);
    expect(pub.status).toBe("inbox_draft");
    expect(pub.remotePostId).toBe("tt_pub_99");

    const comment = await tiktokAdapter.postComment(acc, "tt_pub_99", "Test comment");
    expect(comment.supported).toBe(false);
    expect(comment.errorCode).toBe("UNSUPPORTED_BY_PLATFORM");
    expect(comment.externalUrl).toContain("tiktok.com");
  });

  it("Demo adapter simulates publish, status completion, recent posts, and comments", async () => {
    const demoIg = createDemoAdapter("instagram");
    const acc = makeAccount("instagram");
    const formatted = formatPostForPlatform("instagram", {
      description: "Demo IG",
      hashtags: ["demo"],
    });
    const first = await demoIg.publishReel(acc, sampleMedia, formatted);
    expect(first.status).toBe("processing");
    const done = await demoIg.checkPublishStatus!(acc, first.remotePostId!);
    expect(done.status).toBe("published");

    const posted = await demoIg.postComment(acc, done.remotePostId!, "Nice shot");
    expect(posted.supported).toBe(true);
    const list = await demoIg.listComments(acc, done.remotePostId!);
    expect(list.some((c) => c.text === "Nice shot")).toBe(true);
  });

  it("Facebook OAuth exchange identifies eligible vs read-only bound Pages", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/oauth/access_token")) {
        return Response.json({ access_token: "meta_user_tok", expires_in: 3600 });
      }
      if (url.includes("/me/accounts")) {
        return Response.json({
          data: [
            {
              id: "page_readonly",
              name: "Read Only Page",
              access_token: "tok_ro",
              tasks: ["ANALYZE"],
            },
            {
              id: "page_creator",
              name: "Creator Main Page",
              access_token: "tok_creator",
              tasks: ["CREATE_CONTENT", "MANAGE"],
            },
          ],
        });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const exchanged = await facebookAdapter.exchangeCode("code_fb");
    expect(exchanged.accountExternalId).toBe("page_creator");
    const available = exchanged.metadata.availableAccounts as Array<{
      id: string;
      canPost: boolean;
      reason?: string;
    }>;
    expect(available).toHaveLength(2);
    expect(available[0]).toMatchObject({
      id: "page_readonly",
      canPost: false,
    });
    expect(available[0].reason).toContain("CREATE_CONTENT");
    expect(available[1]).toMatchObject({
      id: "page_creator",
      canPost: true,
    });
  });

  it("Instagram OAuth exchange identifies linked IG accounts vs unlinked Pages", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/oauth/access_token")) {
        return Response.json({ access_token: "meta_long_tok", expires_in: 3600 });
      }
      if (url.includes("/me/accounts")) {
        return Response.json({
          data: [
            {
              id: "page_no_ig",
              name: "Page Without IG",
              tasks: ["CREATE_CONTENT"],
            },
            {
              id: "page_with_ig",
              name: "Studio Page",
              tasks: ["CREATE_CONTENT"],
              instagram_business_account: {
                id: "ig_biz_99",
                username: "yanu.studio",
                name: "Yanu Studio",
              },
            },
          ],
        });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const exchanged = await instagramAdapter.exchangeCode("code_ig");
    expect(exchanged.accountExternalId).toBe("ig_biz_99");
    expect(exchanged.handle).toBe("@yanu.studio");
    const available = exchanged.metadata.availableAccounts as Array<{
      id: string;
      canPost: boolean;
      reason?: string;
    }>;
    expect(available).toHaveLength(2);
    expect(available[0].canPost).toBe(false);
    expect(available[0].reason).toContain("No Instagram Business or Creator");
    expect(available[1]).toMatchObject({
      id: "ig_biz_99",
      canPost: true,
    });
  });
});

function routeFetch(routes: Array<[RegExp, (url: string, init?: RequestInit) => Response]>) {
  const calls: string[] = [];
  const fn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push(`${init?.method ?? "GET"} ${url}`);
    for (const [re, handler] of routes) if (re.test(url)) return handler(url, init);
    throw new Error(`Unexpected fetch: ${url}`);
  });
  globalThis.fetch = fn as unknown as typeof fetch;
  return calls;
}
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

describe("adapter status, metrics and management", () => {
  it("YouTube getVideoMetrics batches 60 ids into 2 videos.list calls and parses numbers", async () => {
    const calls = routeFetch([
      [/youtube\/v3\/videos\?/, (url) => {
        const ids = new URL(url).searchParams.get("id")!.split(",");
        return json({ items: ids.map((id) => ({ id, statistics: { viewCount: "10", likeCount: "2", commentCount: "1" } })) });
      }],
    ]);
    const ids = Array.from({ length: 60 }, (_, i) => `v${i}`);
    const out = await youtubeAdapter.getVideoMetrics!(makeAccount("youtube"), ids);
    expect(calls.filter((c) => c.includes("/videos?"))).toHaveLength(2);
    expect(out.v59).toEqual({ views: 10, likes: 2, comments: 1 });
  });

  it("YouTube getVideoStatus: empty items is missing; 500 and 401 are unknown", async () => {
    routeFetch([[/videos\?/, () => json({ items: [] })]]);
    expect(await youtubeAdapter.getVideoStatus!(makeAccount("youtube"), "gone")).toBe("missing");
    routeFetch([[/videos\?/, () => json({ error: { message: "boom" } }, 500)]]);
    expect(await youtubeAdapter.getVideoStatus!(makeAccount("youtube"), "x")).toBe("unknown");
    routeFetch([[/videos\?/, () => json({ error: { message: "auth" } }, 401)]]);
    expect(await youtubeAdapter.getVideoStatus!(makeAccount("youtube"), "x")).toBe("unknown");
  });

  it("Facebook getVideoStatus: code 100 is missing only when the Page is still readable", async () => {
    const account = makeAccount("facebook", { pageId: "page_1" });
    routeFetch([
      [/\/vid_1\?/, () => json({ error: { code: 100, message: "does not exist" } }, 400)],
      [/\/page_1\?/, () => json({ id: "page_1" })],
    ]);
    expect(await facebookAdapter.getVideoStatus!(account, "vid_1")).toBe("missing");
    routeFetch([
      [/\/vid_1\?/, () => json({ error: { code: 100, message: "does not exist" } }, 400)],
      [/\/page_1\?/, () => json({ error: { code: 190, message: "token" } }, 400)],
    ]);
    expect(await facebookAdapter.getVideoStatus!(account, "vid_1")).toBe("unknown");
  });

  it("Instagram getVideoStatus: code 100 is missing only when the account is still readable", async () => {
    const account = makeAccount("instagram", { igUserId: "ig_1" });
    routeFetch([
      [/\/m_1\?/, () => json({ error: { code: 100, message: "does not exist" } }, 400)],
      [/\/ig_1\?/, () => json({ id: "ig_1" })],
    ]);
    expect(await instagramAdapter.getVideoStatus!(account, "m_1")).toBe("missing");
    routeFetch([
      [/\/m_1\?/, () => json({ error: { code: 100, message: "cannot be loaded due to missing permissions" } }, 400)],
      [/\/ig_1\?/, () => json({ error: { code: 190, message: "token" } }, 400)],
    ]);
    expect(await instagramAdapter.getVideoStatus!(account, "m_1")).toBe("unknown");
  });

  it("Instagram getVideoMetrics keeps likes/comments when insights permission is missing", async () => {
    routeFetch([
      [/\/insights\?/, () => json({ error: { code: 10, message: "permission" } }, 403)],
      [/\/m_1\?/, () => json({ id: "m_1", like_count: 4, comments_count: 2 })],
    ]);
    const out = await instagramAdapter.getVideoMetrics!(makeAccount("instagram", { igUserId: "ig_1" }), ["m_1"]);
    expect(out.m_1.likes).toBe(4);
    expect(out.m_1.comments).toBe(2);
    expect(out.m_1.views).toBeUndefined();
  });

  it("Instagram updateVideo is unsupported and makes no request", async () => {
    const calls = routeFetch([]);
    const res = await instagramAdapter.updateVideo!(makeAccount("instagram"), "m_1", { description: "x" });
    expect(res).toMatchObject({ ok: false, unsupported: true });
    expect(calls).toHaveLength(0);
  });

  it("Demo adapter implements status, metrics, account metrics, edit and delete", async () => {
    const demo = createDemoAdapter("youtube");
    const account = makeAccount("youtube");
    expect(await demo.getVideoStatus!(account, "yt_demo_vid_101")).toBe("live");
    const m = await demo.getVideoMetrics!(account, ["a", "b"]);
    expect(typeof m.a.views).toBe("number");
    expect((await demo.getAccountMetrics!(account)).lifetime.views).toBeGreaterThan(0);
    expect(await demo.updateVideo!(account, "a", { title: "t" })).toEqual({ ok: true });
    expect(await demo.deleteVideo!(account, "a")).toEqual({ ok: true });
    expect(await demo.getVideoStatus!(account, "a")).toBe("missing");
    expect(demo.capabilities.canDelete).toBe(true);
  });

  it("YouTube listRecentPosts reads the uploads playlist (2 quota units), not search (100)", async () => {
    const calls = routeFetch([
      [/\/channels\?/, () => json({ items: [{ contentDetails: { relatedPlaylists: { uploads: "UU_1" } } }] })],
      [/\/playlistItems\?/, () =>
        json({
          items: [
            {
              snippet: { title: "Clip", description: "d", publishedAt: "2026-12-01T00:00:00Z", resourceId: { videoId: "v1" }, thumbnails: { medium: { url: "t" } } },
              contentDetails: { videoId: "v1", videoPublishedAt: "2026-12-01T00:00:00Z" },
            },
          ],
        })],
    ]);
    const posts = await youtubeAdapter.listRecentPosts(makeAccount("youtube"), 50);
    expect(calls.some((c) => c.includes("/search?"))).toBe(false);
    expect(calls.find((c) => c.includes("/playlistItems?"))).toContain("maxResults=50");
    expect(posts).toEqual([
      expect.objectContaining({ remotePostId: "v1", title: "Clip", remoteUrl: "https://youtube.com/shorts/v1" }),
    ]);
  });

  it("cuts titles on whole characters so emoji are never split", async () => {
    const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
    const caption = `${"a".repeat(59)}😀 more text`;
    routeFetch([
      [/video_reels\?/, () => json({ data: [{ id: "f1", description: caption, permalink_url: "/reel/f1", created_time: "2026-12-04T13:18:13+0000" }] })],
      [/\/media\?/, () => json({ data: [{ id: "i1", caption, permalink: "https://instagram.com/p/i1", timestamp: "2026-12-04T13:18:13+0000" }] })],
    ]);
    const [fb] = await facebookAdapter.listRecentPosts(makeAccount("facebook", { pageId: "p1" }), 5);
    const [ig] = await instagramAdapter.listRecentPosts(makeAccount("instagram", { igUserId: "u1" }), 5);
    expect(LONE_SURROGATE.test(fb.title)).toBe(false);
    expect(LONE_SURROGATE.test(ig.title)).toBe(false);
    expect(Array.from(fb.title)).toHaveLength(60);
    const yt = formatPostForPlatform("youtube", { title: "b".repeat(99) + "😀😀", description: "", hashtags: [] });
    expect(LONE_SURROGATE.test(yt.title ?? "")).toBe(false);
  });

  it("Facebook views use the video's Views count (what Facebook shows), falling back to Reels plays", async () => {
    routeFetch([
      [/\/v1\?fields=/, () => json({ id: "v1", views: 5011, likes: { summary: { total_count: 1 } } })],
      [/\/v1\/video_insights\?/, () => json({ data: [{ name: "blue_reels_play_count", values: [{ value: 3772 }] }] })],
      [/\/v2\?fields=/, () => json({ id: "v2", likes: { summary: { total_count: 1 } } })],
      [/\/v2\/video_insights\?/, () => json({ data: [{ name: "blue_reels_play_count", values: [{ value: 40 }] }] })],
    ]);
    const out = await facebookAdapter.getVideoMetrics!(makeAccount("facebook", { pageId: "p1" }), ["v1", "v2"]);
    expect(out.v1.views).toBe(5011);
    expect(out.v2.views).toBe(40);
  });

  it("Facebook getVideoMetrics reads likes and comments from the video and tolerates missing read_insights", async () => {
    routeFetch([
      [/video_insights\?/, () => json({ error: { code: 200, message: "read_insights permission missing" } }, 403)],
      [/\/v1\?fields=views,likes\.summary\(true\)/, () =>
        json({ likes: { data: [], summary: { total_count: 14 } }, comments: { data: [], summary: { total_count: 2 } }, id: "v1" })],
    ]);
    const out = await facebookAdapter.getVideoMetrics!(makeAccount("facebook", { pageId: "p1" }), ["v1"]);
    expect(out.v1).toEqual({ likes: 14, comments: 2 });
  });
});

