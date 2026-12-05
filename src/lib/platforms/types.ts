import type {
  MediaAssetRecord,
  MetricValues,
  Platform,
  PlatformAccountRecord,
  TargetStatus,
} from "@/lib/store/types";
import type { FormattedPlatformPost } from "./formatter";

export interface PlatformCapabilities {
  platform: Platform;
  label: string;
  tier: "primary" | "optional";
  supportsDirectPublish: boolean;
  supportsCommenting: boolean;
  publishModeNote: string;
  commentNote?: string;
  canEditTitle: boolean;
  canEditDescription: boolean;
  canDelete: boolean;
}

export type VideoStatus = "live" | "missing" | "unknown";

export type ManageResult =
  | { ok: true }
  | { ok: false; unsupported?: boolean; /** Not a video the dashboard knows. */ notFound?: boolean; error: string };

export interface VideoEditPatch {
  title?: string;
  description?: string;
  tags?: string[];
  privacy?: "public" | "unlisted" | "private";
}

export interface AccountMetrics {
  lifetime: MetricValues;
  last28?: MetricValues;
  prev28?: MetricValues;
}

export interface BoundAccountOption {
  id: string;
  displayName: string;
  handle: string;
  avatarUrl: string | null;
  linkedPageId?: string;
  linkedPageName?: string;
  canPost: boolean;
  reason?: string;
}

export interface OAuthExchangeResult {
  accountExternalId: string;
  displayName: string;
  handle: string;
  avatarUrl: string | null;
  accessToken: string;
  refreshToken: string | null;
  expiresInSec: number | null;
  scopes: string[];
  metadata: Record<string, unknown>;
}

export interface TokenRefreshResult {
  accessToken: string;
  refreshToken: string | null;
  expiresInSec: number | null;
}

export interface PublishResult {
  status: Extract<TargetStatus, "published" | "processing" | "inbox_draft" | "failed">;
  remotePostId: string | null;
  remoteUrl: string | null;
  errorMessage?: string;
}

export interface RemotePost {
  platform: Platform;
  remotePostId: string;
  title: string;
  caption: string;
  remoteUrl: string;
  thumbnailUrl: string | null;
  publishedAt: string;
  metrics?: {
    views?: number;
    likes?: number;
    comments?: number;
  };
}

export interface PlatformComment {
  id: string;
  platform: Platform;
  remotePostId: string;
  authorName: string;
  text: string;
  publishedAt: string;
}

export interface PostCommentResult {
  supported: boolean;
  comment?: PlatformComment;
  errorCode?: "UNSUPPORTED_BY_PLATFORM" | "API_ERROR";
  errorMessage?: string;
  externalUrl?: string;
}

export interface PlatformAdapter {
  readonly platform: Platform;
  readonly capabilities: PlatformCapabilities;
  isConfigured(): boolean;
  getAuthUrl(state: string, codeChallenge?: string): string;
  exchangeCode(
    code: string,
    codeVerifier?: string,
  ): Promise<OAuthExchangeResult>;
  refreshToken?(refreshToken: string): Promise<TokenRefreshResult>;
  publishReel(
    account: PlatformAccountRecord,
    media: MediaAssetRecord,
    formatted: FormattedPlatformPost,
  ): Promise<PublishResult>;
  checkPublishStatus?(
    account: PlatformAccountRecord,
    remoteContainerId: string,
  ): Promise<PublishResult>;
  listRecentPosts(
    account: PlatformAccountRecord,
    limit?: number,
  ): Promise<RemotePost[]>;
  listComments(
    account: PlatformAccountRecord,
    remotePostId: string,
  ): Promise<PlatformComment[]>;
  postComment(
    account: PlatformAccountRecord,
    remotePostId: string,
    text: string,
    parentCommentId?: string,
  ): Promise<PostCommentResult>;
  /** "missing" only on an explicit not-found from the platform; anything else is "unknown". */
  getVideoStatus?(account: PlatformAccountRecord, remotePostId: string): Promise<VideoStatus>;
  /** Fields the platform did not return (or we lack permission for) stay undefined. */
  getVideoMetrics?(
    account: PlatformAccountRecord,
    remotePostIds: string[],
  ): Promise<Record<string, MetricValues>>;
  getAccountMetrics?(account: PlatformAccountRecord): Promise<AccountMetrics>;
  updateVideo?(
    account: PlatformAccountRecord,
    remotePostId: string,
    patch: VideoEditPatch,
  ): Promise<ManageResult>;
  deleteVideo?(account: PlatformAccountRecord, remotePostId: string): Promise<ManageResult>;
}
