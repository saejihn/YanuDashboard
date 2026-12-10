import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { encryptToken, verifyHashTimingSafe } from "@/lib/crypto";
import { TERMINAL_TARGET_STATUSES } from "./types";
import type {
  ApiKeyRecord,
  CreateApiKeyInput,
  CreateMediaAssetInput,
  CreatePostInput,
  CreatePostTargetInput,
  MediaAssetRecord,
  MetricRow,
  MetricSnapshotRow,
  Platform,
  PlatformAccountRecord,
  PostRecord,
  PostStatus,
  PostTargetRecord,
  PostWithDetails,
  TrackedVideoInput,
  TrackedVideoPatch,
  TrackedVideoRecord,
  UpdatePostTargetPatch,
  UpsertPlatformAccountInput,
  YanuStore,
} from "./types";

interface SerializedStore {
  accounts: PlatformAccountRecord[];
  media: MediaAssetRecord[];
  posts: PostRecord[];
  targets: PostTargetRecord[];
  apiKeys: ApiKeyRecord[];
  trackedVideos: TrackedVideoRecord[];
  metricLatest: MetricRow[];
  metricSnapshots: MetricSnapshotRow[];
}

// Older store.json files predate these fields; fill defaults so reads stay type-correct.
function normalizeState(state: SerializedStore): SerializedStore {
  state.trackedVideos ??= [];
  state.metricLatest ??= [];
  state.metricSnapshots ??= [];
  for (const p of state.posts) p.firstComment ??= "";
  for (const t of state.targets) {
    t.removedAt ??= null;
    t.checkedAt ??= null;
    t.firstCommentStatus ??= "none";
    t.firstCommentId ??= null;
    t.firstCommentError ??= null;
  }
  return state;
}

function metricKey(r: { platform: string; subject: string; day?: string }): string {
  return `${r.platform}|${r.subject}|${r.day ?? ""}`;
}

function reviveDates<T>(obj: T): T {
  if (!obj || typeof obj !== "object") return obj;
  if (Array.isArray(obj)) return obj.map(reviveDates) as unknown as T;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (
      typeof v === "string" &&
      (k.endsWith("At") || k === "tokenExpiresAt") &&
      !Number.isNaN(Date.parse(v))
    ) {
      out[k] = new Date(v);
    } else if (v && typeof v === "object") {
      out[k] = reviveDates(v);
    } else {
      out[k] = v;
    }
  }
  return out as T;
}

function buildSeedState(): SerializedStore {
  const now = new Date();
  const oneHourAgo = new Date(now.getTime() - 1000 * 60 * 60);
  const expiresIn30Days = new Date(now.getTime() + 1000 * 60 * 60 * 24 * 30);

  const ytId = randomUUID();
  const igId = randomUUID();
  const fbId = randomUUID();
  const ttId = randomUUID();
  const mediaId = randomUUID();
  const postId = randomUUID();

  return {
    accounts: [
      {
        id: ytId,
        platform: "youtube",
        accountExternalId: "UC_demo_yanu_shorts",
        displayName: "Yanu Studio",
        handle: "@yanustudio",
        avatarUrl: null,
        accessTokenEnc: encryptToken("demo-yt-access"),
        refreshTokenEnc: encryptToken("demo-yt-refresh"),
        tokenExpiresAt: expiresIn30Days,
        scopes: [
          "https://www.googleapis.com/auth/youtube.upload",
          "https://www.googleapis.com/auth/youtube.force-ssl",
        ],
        metadata: { mode: "demo" },
        status: "connected",
        createdAt: oneHourAgo,
        updatedAt: oneHourAgo,
      },
      {
        id: igId,
        platform: "instagram",
        accountExternalId: "ig_demo_17841400",
        displayName: "Yanu Studio",
        handle: "@yanu.studio",
        avatarUrl: null,
        accessTokenEnc: encryptToken("demo-ig-access"),
        refreshTokenEnc: null,
        tokenExpiresAt: expiresIn30Days,
        scopes: [
          "instagram_basic",
          "instagram_content_publish",
          "instagram_manage_comments",
        ],
        metadata: {
          igUserId: "ig_demo_17841400",
          linkedPageId: "fb_demo_page_9021",
          mode: "demo",
          availableAccounts: [
            {
              id: "ig_demo_17841400",
              displayName: "Yanu Studio",
              handle: "@yanu.studio",
              avatarUrl: null,
              linkedPageId: "fb_demo_page_9021",
              linkedPageName: "Yanu Studio Page",
              canPost: true,
            },
            {
              id: "ig_demo_17841499",
              displayName: "Yanu Behind The Scenes",
              handle: "@yanu.bts",
              avatarUrl: null,
              linkedPageId: "fb_demo_page_9022",
              linkedPageName: "Yanu BTS Page",
              canPost: true,
            },
            {
              id: "unlinked_page_fb_demo_page_9023",
              displayName: "Personal Archive Page",
              handle: "No Instagram linked",
              avatarUrl: null,
              linkedPageId: "fb_demo_page_9023",
              linkedPageName: "Personal Archive Page",
              canPost: false,
              reason:
                "No Instagram Business or Creator account is linked to this Facebook Page.",
            },
          ],
        },
        status: "connected",
        createdAt: oneHourAgo,
        updatedAt: oneHourAgo,
      },
      {
        id: fbId,
        platform: "facebook",
        accountExternalId: "fb_demo_page_9021",
        displayName: "Yanu Studio",
        handle: "YanuStudioPage",
        avatarUrl: null,
        accessTokenEnc: encryptToken("demo-fb-access"),
        refreshTokenEnc: null,
        tokenExpiresAt: expiresIn30Days,
        scopes: [
          "pages_show_list",
          "pages_read_engagement",
          "pages_manage_posts",
        ],
        metadata: {
          pageId: "fb_demo_page_9021",
          mode: "demo",
          availableAccounts: [
            {
              id: "fb_demo_page_9021",
              displayName: "Yanu Studio",
              handle: "YanuStudioPage",
              avatarUrl: null,
              linkedPageId: "fb_demo_page_9021",
              linkedPageName: "Yanu Studio",
              canPost: true,
            },
            {
              id: "fb_demo_page_9022",
              displayName: "Yanu BTS Page",
              handle: "YanuBTS",
              avatarUrl: null,
              linkedPageId: "fb_demo_page_9022",
              linkedPageName: "Yanu BTS Page",
              canPost: true,
            },
            {
              id: "fb_demo_page_9023",
              displayName: "Read-Only Client Page",
              handle: "ReadOnlyClient",
              avatarUrl: null,
              linkedPageId: "fb_demo_page_9023",
              linkedPageName: "Read-Only Client Page",
              canPost: false,
              reason:
                "Your Meta role on this Page is missing CREATE_CONTENT permission.",
            },
          ],
        },
        status: "connected",
        createdAt: oneHourAgo,
        updatedAt: oneHourAgo,
      },
      {
        id: ttId,
        platform: "tiktok",
        accountExternalId: "tt_demo_creator_44",
        displayName: "Yanu Studio",
        handle: "@yanustudio",
        avatarUrl: null,
        accessTokenEnc: encryptToken("demo-tt-access"),
        refreshTokenEnc: encryptToken("demo-tt-refresh"),
        tokenExpiresAt: expiresIn30Days,
        scopes: ["user.info.basic", "video.list", "video.upload"],
        metadata: { publishMode: "inbox_draft", mode: "demo" },
        status: "connected",
        createdAt: oneHourAgo,
        updatedAt: oneHourAgo,
      },
    ],
    media: [
      {
        id: mediaId,
        filename: "desk-lighting-breakdown.mp4",
        mimeType: "video/mp4",
        sizeBytes: 18_420_000,
        durationSec: 34,
        width: 1080,
        height: 1920,
        storageKey: null,
        publicUrl: "https://storage.googleapis.com/gtv-videos-bucket/sample/ForBiggerEscapes.mp4",
        thumbnailUrl: null,
        cleanedUpAt: oneHourAgo,
        createdAt: oneHourAgo,
      },
    ],
    posts: [
      {
        id: postId,
        mediaAssetId: mediaId,
        title: "One key light setup for vertical video",
        description:
          "How a single diffused key light and a dark wall clean up 9:16 studio shots without extra clutter.",
        hashtags: ["filmmaking", "lighting", "reels", "shorts"],
        platformOverrides: {},
        source: "web",
        status: "published",
        firstComment: "",
        createdAt: oneHourAgo,
        updatedAt: oneHourAgo,
      },
    ],
    targets: [
      {
        id: randomUUID(),
        postId,
        platform: "youtube",
        platformAccountId: ytId,
        remotePostId: "yt_demo_vid_101",
        remoteUrl: "https://youtube.com/shorts/yt_demo_vid_101",
        status: "published",
        errorMessage: null,
        scheduledAt: null,
        publishedAt: oneHourAgo,
        removedAt: null,
        checkedAt: null,
        firstCommentStatus: "none",
        firstCommentId: null,
        firstCommentError: null,
        updatedAt: oneHourAgo,
      },
      {
        id: randomUUID(),
        postId,
        platform: "instagram",
        platformAccountId: igId,
        remotePostId: "ig_demo_reel_202",
        remoteUrl: "https://www.instagram.com/reel/ig_demo_reel_202/",
        status: "published",
        errorMessage: null,
        scheduledAt: null,
        publishedAt: oneHourAgo,
        removedAt: null,
        checkedAt: null,
        firstCommentStatus: "none",
        firstCommentId: null,
        firstCommentError: null,
        updatedAt: oneHourAgo,
      },
      {
        id: randomUUID(),
        postId,
        platform: "facebook",
        platformAccountId: fbId,
        remotePostId: "fb_demo_reel_303",
        remoteUrl: "https://www.facebook.com/reel/fb_demo_reel_303",
        status: "published",
        errorMessage: null,
        scheduledAt: null,
        publishedAt: oneHourAgo,
        removedAt: null,
        checkedAt: null,
        firstCommentStatus: "none",
        firstCommentId: null,
        firstCommentError: null,
        updatedAt: oneHourAgo,
      },
    ],
    apiKeys: [],
    trackedVideos: [],
    metricLatest: [],
    metricSnapshots: [],
  };
}

export class LocalDemoStore implements YanuStore {
  // Local dev only: in memory is enough.
  private loginAttempts = new Map<string, { failures: number; windowStart: number }>();

  private readonly filePath: string;
  private readonly seedIfMissing: boolean;

  constructor(filePath?: string, seedIfMissing = true) {
    this.filePath =
      filePath ?? path.join(process.cwd(), ".yanu-demo", "store.json");
    this.seedIfMissing = seedIfMissing;
  }

  private readState(): SerializedStore {
    if (!fs.existsSync(this.filePath)) {
      const initial: SerializedStore = this.seedIfMissing
        ? buildSeedState()
        : { accounts: [], media: [], posts: [], targets: [], apiKeys: [], trackedVideos: [], metricLatest: [], metricSnapshots: [] };
      this.writeState(normalizeState(initial));
      return initial;
    }
    const raw = fs.readFileSync(this.filePath, "utf8");
    return normalizeState(reviveDates(JSON.parse(raw) as SerializedStore));
  }

  private writeState(state: SerializedStore): void {
    const dir = path.dirname(this.filePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    const tmp = `${this.filePath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(state, null, 2), "utf8");
    fs.renameSync(tmp, this.filePath);
  }

  async listPlatformAccounts(): Promise<PlatformAccountRecord[]> {
    return this.readState().accounts;
  }

  async getPlatformAccount(
    platform: Platform,
  ): Promise<PlatformAccountRecord | null> {
    return (
      this.readState().accounts.find((a) => a.platform === platform) ?? null
    );
  }

  async upsertPlatformAccount(
    input: UpsertPlatformAccountInput,
  ): Promise<PlatformAccountRecord> {
    const state = this.readState();
    const now = new Date();
    const existingIdx = state.accounts.findIndex(
      (a) =>
        a.platform === input.platform &&
        a.accountExternalId === input.accountExternalId,
    );

    if (existingIdx >= 0) {
      const updated: PlatformAccountRecord = {
        ...state.accounts[existingIdx],
        ...input,
        updatedAt: now,
      };
      state.accounts[existingIdx] = updated;
      this.writeState(state);
      return updated;
    }

    const created: PlatformAccountRecord = {
      id: randomUUID(),
      ...input,
      createdAt: now,
      updatedAt: now,
    };
    state.accounts.push(created);
    this.writeState(state);
    return created;
  }

  async deletePlatformAccount(platform: Platform): Promise<void> {
    const state = this.readState();
    state.accounts = state.accounts.filter((a) => a.platform !== platform);
    this.writeState(state);
  }

  async createMediaAsset(
    input: CreateMediaAssetInput,
  ): Promise<MediaAssetRecord> {
    const state = this.readState();
    const created: MediaAssetRecord = {
      id: randomUUID(),
      ...input,
      cleanedUpAt: null,
      createdAt: new Date(),
    };
    state.media.push(created);
    this.writeState(state);
    return created;
  }

  async getMediaAsset(id: string): Promise<MediaAssetRecord | null> {
    return this.readState().media.find((m) => m.id === id) ?? null;
  }

  async markMediaAssetCleanedUp(id: string): Promise<void> {
    const state = this.readState();
    const item = state.media.find((m) => m.id === id);
    if (item) {
      item.cleanedUpAt = new Date();
      this.writeState(state);
    }
  }

  async isMediaAssetInUse(mediaAssetId: string, exceptPostId: string): Promise<boolean> {
    const state = this.readState();
    const postIds = new Set(
      state.posts.filter((p) => p.mediaAssetId === mediaAssetId && p.id !== exceptPostId).map((p) => p.id),
    );
    return state.targets.some((t) => postIds.has(t.postId) && !TERMINAL_TARGET_STATUSES.includes(t.status));
  }

  async createPostWithTargets(
    postInput: CreatePostInput,
    targetInputs: CreatePostTargetInput[],
  ): Promise<PostWithDetails> {
    const state = this.readState();
    const now = new Date();
    const post: PostRecord = {
      id: randomUUID(),
      ...postInput,
      firstComment: postInput.firstComment ?? "",
      createdAt: now,
      updatedAt: now,
    };
    state.posts.push(post);

    const targets: PostTargetRecord[] = targetInputs.map((t) => ({
      id: randomUUID(),
      postId: post.id,
      platform: t.platform,
      platformAccountId: t.platformAccountId,
      remotePostId: t.remotePostId,
      remoteUrl: t.remoteUrl,
      status: t.status,
      errorMessage: t.errorMessage,
      scheduledAt: t.scheduledAt ?? null,
      publishedAt: null,
      removedAt: null,
      checkedAt: null,
      firstCommentStatus: t.firstCommentStatus ?? "none",
      firstCommentId: null,
      firstCommentError: null,
      updatedAt: now,
    }));
    state.targets.push(...targets);
    this.writeState(state);

    const media = state.media.find((m) => m.id === post.mediaAssetId) ?? null;
    return { ...post, media, targets };
  }

  async getPostWithTargets(id: string): Promise<PostWithDetails | null> {
    const state = this.readState();
    const post = state.posts.find((p) => p.id === id);
    if (!post) return null;
    const media = state.media.find((m) => m.id === post.mediaAssetId) ?? null;
    const targets = state.targets.filter((t) => t.postId === post.id);
    return { ...post, media, targets };
  }

  async listPostsWithTargets(limit = 30): Promise<PostWithDetails[]> {
    const state = this.readState();
    const sorted = [...state.posts]
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .slice(0, limit);
    return sorted.map((post) => ({
      ...post,
      media: state.media.find((m) => m.id === post.mediaAssetId) ?? null,
      targets: state.targets.filter((t) => t.postId === post.id),
    }));
  }

  async updatePostStatus(id: string, status: PostStatus): Promise<void> {
    const state = this.readState();
    const post = state.posts.find((p) => p.id === id);
    if (post) {
      post.status = status;
      post.updatedAt = new Date();
      this.writeState(state);
    }
  }

  async deleteScheduledPost(id: string): Promise<"deleted" | "not_found" | "started"> {
    const state = this.readState();
    if (!state.posts.some((p) => p.id === id)) return "not_found";
    if (state.targets.some((t) => t.postId === id && t.status !== "scheduled")) return "started";
    state.posts = state.posts.filter((p) => p.id !== id);
    state.targets = state.targets.filter((t) => t.postId !== id);
    this.writeState(state);
    return "deleted";
  }

  async updatePostTarget(
    targetId: string,
    patch: UpdatePostTargetPatch,
  ): Promise<PostTargetRecord | null> {
    const state = this.readState();
    const target = state.targets.find((t) => t.id === targetId);
    if (!target) return null;
    if (patch.status !== undefined) target.status = patch.status;
    if (patch.remotePostId !== undefined)
      target.remotePostId = patch.remotePostId;
    if (patch.remoteUrl !== undefined) target.remoteUrl = patch.remoteUrl;
    if (patch.errorMessage !== undefined)
      target.errorMessage = patch.errorMessage;
    if (patch.scheduledAt !== undefined) target.scheduledAt = patch.scheduledAt;
    if (patch.publishedAt !== undefined) target.publishedAt = patch.publishedAt;
    if (patch.removedAt !== undefined) target.removedAt = patch.removedAt;
    if (patch.checkedAt !== undefined) target.checkedAt = patch.checkedAt;
    if (patch.firstCommentStatus !== undefined)
      target.firstCommentStatus = patch.firstCommentStatus;
    if (patch.firstCommentId !== undefined) target.firstCommentId = patch.firstCommentId;
    if (patch.firstCommentError !== undefined)
      target.firstCommentError = patch.firstCommentError;
    target.updatedAt = new Date();
    this.writeState(state);
    return target;
  }

  async listDueScheduledTargets(now = new Date()): Promise<PostTargetRecord[]> {
    const state = this.readState();
    const nowMs = now.getTime();
    return state.targets.filter(
      (t) =>
        t.status === "scheduled" &&
        t.scheduledAt != null &&
        t.scheduledAt.getTime() <= nowMs,
    );
  }

  async claimFirstComment(targetId: string, opts?: { staleBefore?: Date }): Promise<boolean> {
    const state = this.readState();
    const target = state.targets.find((t) => t.id === targetId);
    const stale =
      target?.firstCommentStatus === "posting" &&
      opts?.staleBefore !== undefined &&
      new Date(target.updatedAt).getTime() < opts.staleBefore.getTime();
    if (!target || (target.firstCommentStatus !== "pending" && target.firstCommentStatus !== "failed" && !stale)) {
      return false;
    }
    target.firstCommentStatus = "posting";
    target.updatedAt = new Date();
    this.writeState(state);
    return true;
  }

  async updatePost(id: string, patch: { title?: string; description?: string }): Promise<void> {
    const state = this.readState();
    const post = state.posts.find((p) => p.id === id);
    if (!post) return;
    if (patch.title !== undefined) post.title = patch.title;
    if (patch.description !== undefined) post.description = patch.description;
    post.updatedAt = new Date();
    this.writeState(state);
  }

  async upsertTrackedVideos(videos: TrackedVideoInput[]): Promise<void> {
    const state = this.readState();
    for (const v of videos) {
      const existing = state.trackedVideos.find(
        (t) => t.platform === v.platform && t.remotePostId === v.remotePostId,
      );
      if (existing) {
        Object.assign(existing, { ...v, status: existing.status });
      } else {
        state.trackedVideos.push({ ...v, id: randomUUID(), status: "live", removedAt: null, checkedAt: null });
      }
    }
    this.writeState(state);
  }

  async listTrackedVideos(
    opts: { platform?: Platform; includeRemoved?: boolean } = {},
  ): Promise<TrackedVideoRecord[]> {
    const rows = this.readState()
      .trackedVideos.filter((t) => !opts.platform || t.platform === opts.platform)
      .filter((t) => opts.includeRemoved || t.status === "live")
      .sort((a, b) => b.publishedAt.getTime() - a.publishedAt.getTime());
    const perPlatform = new Map<Platform, number>();
    return rows.filter((t) => {
      const n = (perPlatform.get(t.platform) ?? 0) + 1;
      perPlatform.set(t.platform, n);
      return n <= 50;
    });
  }

  async updateTrackedVideo(
    platform: Platform,
    remotePostId: string,
    patch: TrackedVideoPatch,
  ): Promise<void> {
    const state = this.readState();
    const video = state.trackedVideos.find(
      (t) => t.platform === platform && t.remotePostId === remotePostId,
    );
    if (!video) return;
    if (patch.status !== undefined) video.status = patch.status;
    if (patch.removedAt !== undefined) video.removedAt = patch.removedAt;
    if (patch.checkedAt !== undefined) video.checkedAt = patch.checkedAt;
    this.writeState(state);
  }

  async clearRemoved(): Promise<{ posts: number; trackedVideos: number }> {
    const state = this.readState();
    const removedPostIds = new Set(
      state.posts
        .filter((p) => {
          const real = state.targets.filter((t) => t.postId === p.id && t.platform !== "tiktok");
          return real.length > 0 && real.every((t) => t.status === "removed");
        })
        .map((p) => p.id),
    );
    const trackedBefore = state.trackedVideos.length;
    state.posts = state.posts.filter((p) => !removedPostIds.has(p.id));
    state.targets = state.targets.filter((t) => !removedPostIds.has(t.postId));
    state.trackedVideos = state.trackedVideos.filter((t) => t.status !== "removed");
    this.writeState(state);
    return { posts: removedPostIds.size, trackedVideos: trackedBefore - state.trackedVideos.length };
  }

  async upsertLatestMetrics(rows: MetricRow[]): Promise<void> {
    const state = this.readState();
    const byKey = new Map(state.metricLatest.map((r) => [metricKey(r), r]));
    for (const r of rows) byKey.set(metricKey(r), r);
    state.metricLatest = [...byKey.values()];
    this.writeState(state);
  }

  async listLatestMetrics(): Promise<MetricRow[]> {
    return this.readState().metricLatest;
  }

  async upsertMetricSnapshots(rows: MetricSnapshotRow[]): Promise<void> {
    const state = this.readState();
    const byKey = new Map(state.metricSnapshots.map((r) => [metricKey(r), r]));
    for (const r of rows) byKey.set(metricKey(r), r);
    state.metricSnapshots = [...byKey.values()];
    this.writeState(state);
  }

  async listMetricSnapshots(sinceDay: string): Promise<MetricSnapshotRow[]> {
    return this.readState()
      .metricSnapshots.filter((r) => r.day >= sinceDay)
      .sort((a, b) => a.day.localeCompare(b.day));
  }

  async pruneMetricSnapshots(beforeDay: string): Promise<number> {
    const state = this.readState();
    const before = state.metricSnapshots.length;
    state.metricSnapshots = state.metricSnapshots.filter((r) => r.day >= beforeDay);
    this.writeState(state);
    return before - state.metricSnapshots.length;
  }

  async createApiKey(input: CreateApiKeyInput): Promise<ApiKeyRecord> {
    const state = this.readState();
    const created: ApiKeyRecord = {
      id: randomUUID(),
      ...input,
      lastUsedAt: null,
      revokedAt: null,
      createdAt: new Date(),
    };
    state.apiKeys.push(created);
    this.writeState(state);
    return created;
  }

  async listApiKeys(): Promise<ApiKeyRecord[]> {
    return [...this.readState().apiKeys].sort(
      (a, b) => b.createdAt.getTime() - a.createdAt.getTime(),
    );
  }

  async findActiveApiKeyByRaw(raw: string): Promise<ApiKeyRecord | null> {
    const prefix = raw.slice(0, 12);
    const state = this.readState();
    for (const key of state.apiKeys) {
      if (
        !key.revokedAt &&
        key.keyPrefix === prefix &&
        verifyHashTimingSafe(raw, key.keyHash)
      ) {
        return key;
      }
    }
    return null;
  }

  async touchApiKey(id: string): Promise<void> {
    const state = this.readState();
    const key = state.apiKeys.find((k) => k.id === id);
    if (key) {
      key.lastUsedAt = new Date();
      this.writeState(state);
    }
  }

  async countLoginAttempt(key: string, windowMs: number): Promise<number> {
    const now = Date.now();
    const cur = this.loginAttempts.get(key);
    const next =
      cur && cur.windowStart >= now - windowMs
        ? { failures: cur.failures + 1, windowStart: cur.windowStart }
        : { failures: 1, windowStart: now };
    this.loginAttempts.set(key, next);
    return next.failures;
  }

  async clearLoginAttempts(key: string): Promise<void> {
    this.loginAttempts.delete(key);
  }

  async revokeApiKey(id: string): Promise<void> {
    const state = this.readState();
    const key = state.apiKeys.find((k) => k.id === id);
    if (key) {
      key.revokedAt = new Date();
      this.writeState(state);
    }
  }
}
