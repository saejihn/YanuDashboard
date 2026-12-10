import type { ApiScope } from "@/lib/auth";

export type Platform = "youtube" | "instagram" | "facebook" | "tiktok";

export const PRIMARY_PLATFORMS: Platform[] = ["youtube", "instagram", "facebook"];
export const ALL_PLATFORMS: Platform[] = [
  "youtube",
  "instagram",
  "facebook",
  "tiktok",
];

/** Target statuses that will never touch the staged video again. */
export const TERMINAL_TARGET_STATUSES: readonly string[] = ["published", "inbox_draft", "failed", "removed"];

export type AccountStatus = "connected" | "expired" | "error";
export type PostSource = "web" | "mcp" | "api";
export type PostStatus =
  | "draft"
  | "scheduled"
  | "publishing"
  | "published"
  | "partial_failure"
  | "failed"
  | "removed";
export type TargetStatus =
  | "pending"
  | "scheduled"
  | "uploading"
  | "processing"
  | "published"
  | "inbox_draft"
  | "failed"
  | "removed";

export type FirstCommentStatus = "none" | "pending" | "posting" | "posted" | "failed";

export interface PlatformAccountRecord {
  id: string;
  platform: Platform;
  accountExternalId: string;
  displayName: string;
  handle: string;
  avatarUrl: string | null;
  accessTokenEnc: string;
  refreshTokenEnc: string | null;
  tokenExpiresAt: Date | null;
  scopes: string[];
  metadata: Record<string, unknown>;
  status: AccountStatus;
  createdAt: Date;
  updatedAt: Date;
}

export interface UpsertPlatformAccountInput {
  platform: Platform;
  accountExternalId: string;
  displayName: string;
  handle: string;
  avatarUrl: string | null;
  accessTokenEnc: string;
  refreshTokenEnc: string | null;
  tokenExpiresAt: Date | null;
  scopes: string[];
  metadata: Record<string, unknown>;
  status: AccountStatus;
}

export interface MediaAssetRecord {
  id: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  durationSec: number | null;
  width: number | null;
  height: number | null;
  storageKey: string | null;
  publicUrl: string;
  thumbnailUrl: string | null;
  cleanedUpAt: Date | null;
  createdAt: Date;
}

export interface CreateMediaAssetInput {
  filename: string;
  mimeType: string;
  sizeBytes: number;
  durationSec: number | null;
  width: number | null;
  height: number | null;
  storageKey: string | null;
  publicUrl: string;
  thumbnailUrl: string | null;
}

export interface PostTargetRecord {
  id: string;
  postId: string;
  platform: Platform;
  platformAccountId: string | null;
  remotePostId: string | null;
  remoteUrl: string | null;
  status: TargetStatus;
  errorMessage: string | null;
  scheduledAt: Date | null;
  publishedAt: Date | null;
  removedAt: Date | null;
  checkedAt: Date | null;
  firstCommentStatus: FirstCommentStatus;
  firstCommentId: string | null;
  firstCommentError: string | null;
  updatedAt: Date;
}

export interface PostRecord {
  id: string;
  mediaAssetId: string;
  title: string;
  description: string;
  hashtags: string[];
  platformOverrides: Record<string, Record<string, unknown>>;
  source: PostSource;
  status: PostStatus;
  firstComment: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface PostWithDetails extends PostRecord {
  media: MediaAssetRecord | null;
  targets: PostTargetRecord[];
}

export interface CreatePostInput {
  mediaAssetId: string;
  title: string;
  description: string;
  hashtags: string[];
  platformOverrides: Record<string, Record<string, unknown>>;
  source: PostSource;
  status: PostStatus;
  firstComment?: string;
}

export interface CreatePostTargetInput {
  platform: Platform;
  platformAccountId: string | null;
  status: TargetStatus;
  remotePostId: string | null;
  remoteUrl: string | null;
  errorMessage: string | null;
  scheduledAt?: Date | null;
  firstCommentStatus?: FirstCommentStatus;
}

export interface UpdatePostTargetPatch {
  status?: TargetStatus;
  remotePostId?: string | null;
  remoteUrl?: string | null;
  errorMessage?: string | null;
  scheduledAt?: Date | null;
  publishedAt?: Date | null;
  removedAt?: Date | null;
  checkedAt?: Date | null;
  firstCommentStatus?: FirstCommentStatus;
  firstCommentId?: string | null;
  firstCommentError?: string | null;
}

export interface TrackedVideoInput {
  platform: Platform;
  remotePostId: string;
  title: string;
  caption: string;
  remoteUrl: string;
  thumbnailUrl: string | null;
  publishedAt: Date;
}

export interface TrackedVideoRecord extends TrackedVideoInput {
  id: string;
  status: "live" | "removed";
  removedAt: Date | null;
  checkedAt: Date | null;
}

export interface TrackedVideoPatch {
  status?: "live" | "removed";
  removedAt?: Date | null;
  checkedAt?: Date | null;
}

/** undefined = the platform did not provide this metric. */
export interface MetricValues {
  views?: number;
  likes?: number;
  comments?: number;
  shares?: number;
  saves?: number;
  reach?: number;
}

export const METRIC_KEYS = ["views", "likes", "comments", "shares", "saves", "reach"] as const;

/** subject is a remote post id, or "account" for account-level totals. */
export interface MetricRow extends MetricValues {
  platform: Platform;
  subject: string;
  fetchedAt: Date;
}

export interface MetricSnapshotRow extends MetricValues {
  platform: Platform;
  subject: string;
  /** YYYY-MM-DD in Asia/Manila */
  day: string;
}

export interface ApiKeyRecord {
  id: string;
  name: string;
  keyPrefix: string;
  keyHash: string;
  scopes: ApiScope[];
  lastUsedAt: Date | null;
  revokedAt: Date | null;
  createdAt: Date;
}

export interface CreateApiKeyInput {
  name: string;
  keyPrefix: string;
  keyHash: string;
  scopes: ApiScope[];
}

export interface YanuStore {
  listPlatformAccounts(): Promise<PlatformAccountRecord[]>;
  getPlatformAccount(platform: Platform): Promise<PlatformAccountRecord | null>;
  upsertPlatformAccount(
    input: UpsertPlatformAccountInput,
  ): Promise<PlatformAccountRecord>;
  deletePlatformAccount(platform: Platform): Promise<void>;

  createMediaAsset(input: CreateMediaAssetInput): Promise<MediaAssetRecord>;
  getMediaAsset(id: string): Promise<MediaAssetRecord | null>;
  markMediaAssetCleanedUp(id: string): Promise<void>;
  /** True when a post other than exceptPostId still has a target that will publish this media. */
  isMediaAssetInUse(mediaAssetId: string, exceptPostId: string): Promise<boolean>;

  createPostWithTargets(
    postInput: CreatePostInput,
    targetInputs: CreatePostTargetInput[],
  ): Promise<PostWithDetails>;
  getPostWithTargets(id: string): Promise<PostWithDetails | null>;
  listPostsWithTargets(limit?: number): Promise<PostWithDetails[]>;
  updatePostStatus(id: string, status: PostStatus): Promise<void>;
  /** Deletes the post only while every target is still "scheduled", in one step, so it can't race the publisher. */
  deleteScheduledPost(id: string): Promise<"deleted" | "not_found" | "started">;
  updatePostTarget(
    targetId: string,
    patch: UpdatePostTargetPatch,
  ): Promise<PostTargetRecord | null>;
  listDueScheduledTargets(now?: Date): Promise<PostTargetRecord[]>;
  /** pending|failed -> posting; true only for the caller that changed it. */
  /**
   * Atomically moves a first comment from pending/failed to posting; true when this caller won.
   * With `staleBefore`, a comment stuck in posting since before that time can also be claimed.
   */
  claimFirstComment(targetId: string, opts?: { staleBefore?: Date }): Promise<boolean>;
  updatePost(id: string, patch: { title?: string; description?: string }): Promise<void>;

  upsertTrackedVideos(videos: TrackedVideoInput[]): Promise<void>;
  listTrackedVideos(opts?: { platform?: Platform; includeRemoved?: boolean }): Promise<TrackedVideoRecord[]>;
  updateTrackedVideo(platform: Platform, remotePostId: string, patch: TrackedVideoPatch): Promise<void>;
  clearRemoved(): Promise<{ posts: number; trackedVideos: number }>;

  upsertLatestMetrics(rows: MetricRow[]): Promise<void>;
  listLatestMetrics(): Promise<MetricRow[]>;
  upsertMetricSnapshots(rows: MetricSnapshotRow[]): Promise<void>;
  listMetricSnapshots(sinceDay: string): Promise<MetricSnapshotRow[]>;
  pruneMetricSnapshots(beforeDay: string): Promise<number>;

  /** Atomically counts one login attempt for key within windowMs; returns the count including this one. */
  countLoginAttempt(key: string, windowMs: number): Promise<number>;
  clearLoginAttempts(key: string): Promise<void>;

  createApiKey(input: CreateApiKeyInput): Promise<ApiKeyRecord>;
  listApiKeys(): Promise<ApiKeyRecord[]>;
  findActiveApiKeyByRaw(raw: string): Promise<ApiKeyRecord | null>;
  touchApiKey(id: string): Promise<void>;
  revokeApiKey(id: string): Promise<void>;
}
