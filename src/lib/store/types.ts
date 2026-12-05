import type { ApiScope } from "@/lib/auth";

export type Platform = "youtube" | "instagram" | "facebook" | "tiktok";

export const PRIMARY_PLATFORMS: Platform[] = ["youtube", "instagram", "facebook"];
export const ALL_PLATFORMS: Platform[] = [
  "youtube",
  "instagram",
  "facebook",
  "tiktok",
];

export type AccountStatus = "connected" | "expired" | "error";
export type PostSource = "web" | "mcp" | "api";
export type PostStatus =
  | "draft"
  | "scheduled"
  | "publishing"
  | "published"
  | "partial_failure"
  | "failed";
export type TargetStatus =
  | "pending"
  | "scheduled"
  | "uploading"
  | "processing"
  | "published"
  | "inbox_draft"
  | "failed";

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
}

export interface CreatePostTargetInput {
  platform: Platform;
  platformAccountId: string | null;
  status: TargetStatus;
  remotePostId: string | null;
  remoteUrl: string | null;
  errorMessage: string | null;
  scheduledAt?: Date | null;
}

export interface UpdatePostTargetPatch {
  status?: TargetStatus;
  remotePostId?: string | null;
  remoteUrl?: string | null;
  errorMessage?: string | null;
  scheduledAt?: Date | null;
  publishedAt?: Date | null;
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

  createPostWithTargets(
    postInput: CreatePostInput,
    targetInputs: CreatePostTargetInput[],
  ): Promise<PostWithDetails>;
  getPostWithTargets(id: string): Promise<PostWithDetails | null>;
  listPostsWithTargets(limit?: number): Promise<PostWithDetails[]>;
  updatePostStatus(id: string, status: PostStatus): Promise<void>;
  updatePostTarget(
    targetId: string,
    patch: UpdatePostTargetPatch,
  ): Promise<PostTargetRecord | null>;
  listDueScheduledTargets(now?: Date): Promise<PostTargetRecord[]>;

  createApiKey(input: CreateApiKeyInput): Promise<ApiKeyRecord>;
  listApiKeys(): Promise<ApiKeyRecord[]>;
  findActiveApiKeyByRaw(raw: string): Promise<ApiKeyRecord | null>;
  touchApiKey(id: string): Promise<void>;
  revokeApiKey(id: string): Promise<void>;
}
