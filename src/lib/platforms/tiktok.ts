import { decryptToken } from "@/lib/crypto";
import { getEnv } from "@/lib/env";
import type { MediaAssetRecord, PlatformAccountRecord } from "@/lib/store/types";
import type { FormattedPlatformPost } from "./formatter";
import type {
  OAuthExchangeResult,
  PlatformAdapter,
  PlatformComment,
  PostCommentResult,
  PublishResult,
  RemotePost,
  TokenRefreshResult,
} from "./types";

const TIKTOK_SCOPES = ["user.info.basic", "video.list", "video.upload"];

function getRedirectUri(): string {
  return `${getEnv().appUrl}/api/oauth/tiktok/callback`;
}

export const tiktokAdapter: PlatformAdapter = {
  platform: "tiktok",
  capabilities: {
    platform: "tiktok",
    label: "TikTok",
    tier: "optional",
    supportsDirectPublish: false,
    supportsCommenting: false,
    publishModeNote:
      "Optional in v1: sends Reels to your TikTok Inbox as drafts (unaudited app mode)",
    commentNote:
      "TikTok's public v2 API does not support third-party comment posting. Open the video in TikTok to reply.",

    canEditTitle: false,
    canEditDescription: false,
    canDelete: false,
  },

  isConfigured(): boolean {
    const { tiktok } = getEnv();
    return Boolean(tiktok.clientKey && tiktok.clientSecret);
  },

  getAuthUrl(state: string, codeChallenge?: string): string {
    const { tiktok } = getEnv();
    const params = new URLSearchParams({
      client_key: tiktok.clientKey,
      redirect_uri: getRedirectUri(),
      response_type: "code",
      scope: TIKTOK_SCOPES.join(","),
      state,
    });
    if (codeChallenge) {
      params.set("code_challenge", codeChallenge);
      params.set("code_challenge_method", "S256");
    }
    return `https://www.tiktok.com/v2/auth/authorize/?${params.toString()}`;
  },

  async exchangeCode(
    code: string,
    codeVerifier?: string,
  ): Promise<OAuthExchangeResult> {
    const { tiktok } = getEnv();
    const body = new URLSearchParams({
      client_key: tiktok.clientKey,
      client_secret: tiktok.clientSecret,
      code,
      grant_type: "authorization_code",
      redirect_uri: getRedirectUri(),
    });
    if (codeVerifier) body.set("code_verifier", codeVerifier);

    const tokenRes = await fetch("https://open.tiktokapis.com/v2/oauth/token/", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body,
    });
    if (!tokenRes.ok) {
      throw new Error(`TikTok token exchange failed (${tokenRes.status})`);
    }
    const tokenJson = (await tokenRes.json()) as {
      open_id: string;
      access_token: string;
      refresh_token?: string;
      expires_in?: number;
      scope?: string;
    };

    const userRes = await fetch(
      "https://open.tiktokapis.com/v2/user/info/?fields=open_id,display_name,username,avatar_url",
      {
        headers: { authorization: `Bearer ${tokenJson.access_token}` },
      },
    );
    const userJson = userRes.ok
      ? ((await userRes.json()) as {
          data?: {
            user?: {
              display_name?: string;
              username?: string;
              avatar_url?: string;
            };
          };
        })
      : {};
    const user = userJson.data?.user;

    return {
      accountExternalId: tokenJson.open_id,
      displayName: user?.display_name ?? "TikTok Creator",
      handle: user?.username ? `@${user.username}` : tokenJson.open_id,
      avatarUrl: user?.avatar_url ?? null,
      accessToken: tokenJson.access_token,
      refreshToken: tokenJson.refresh_token ?? null,
      expiresInSec: tokenJson.expires_in ?? 86400,
      scopes: (tokenJson.scope ?? "").split(",").filter(Boolean),
      metadata: { publishMode: "inbox_draft" },
    };
  },

  async refreshToken(refreshToken: string): Promise<TokenRefreshResult> {
    const { tiktok } = getEnv();
    const res = await fetch("https://open.tiktokapis.com/v2/oauth/token/", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_key: tiktok.clientKey,
        client_secret: tiktok.clientSecret,
        grant_type: "refresh_token",
        refresh_token: refreshToken,
      }),
    });
    if (!res.ok) {
      throw new Error(`TikTok token refresh failed (${res.status})`);
    }
    const json = (await res.json()) as {
      access_token: string;
      refresh_token?: string;
      expires_in?: number;
    };
    return {
      accessToken: json.access_token,
      refreshToken: json.refresh_token ?? null,
      expiresInSec: json.expires_in ?? 86400,
    };
  },

  async publishReel(
    account: PlatformAccountRecord,
    media: MediaAssetRecord,
    _formatted: FormattedPlatformPost,
  ): Promise<PublishResult> {
    void _formatted;
    const accessToken = decryptToken(account.accessTokenEnc);
    const mediaRes = await fetch(media.publicUrl);
    if (!mediaRes.ok) {
      return {
        status: "failed",
        remotePostId: null,
        remoteUrl: null,
        errorMessage: `Failed to fetch staged media for TikTok (${mediaRes.status})`,
      };
    }
    const videoBytes = new Uint8Array(await mediaRes.arrayBuffer());

    // Unaudited apps use inbox/video/init so the creator finishes posting from TikTok Inbox
    const initRes = await fetch(
      "https://open.tiktokapis.com/v2/post/publish/inbox/video/init/",
      {
        method: "POST",
        headers: {
          authorization: `Bearer ${accessToken}`,
          "content-type": "application/json; charset=UTF-8",
        },
        body: JSON.stringify({
          source_info: {
            source: "FILE_UPLOAD",
            video_size: videoBytes.byteLength,
            chunk_size: videoBytes.byteLength,
            total_chunk_count: 1,
          },
        }),
      },
    );
    if (!initRes.ok) {
      return {
        status: "failed",
        remotePostId: null,
        remoteUrl: null,
        errorMessage: `TikTok inbox upload init failed (${initRes.status})`,
      };
    }

    const initJson = (await initRes.json()) as {
      data?: { publish_id?: string; upload_url?: string };
      error?: { code?: string; message?: string };
    };
    const publishId = initJson.data?.publish_id;
    const uploadUrl = initJson.data?.upload_url;
    if (!publishId || !uploadUrl) {
      return {
        status: "failed",
        remotePostId: null,
        remoteUrl: null,
        errorMessage:
          initJson.error?.message || "TikTok inbox init missing upload URL",
      };
    }

    const putRes = await fetch(uploadUrl, {
      method: "PUT",
      headers: {
        "content-type": media.mimeType || "video/mp4",
        "content-length": String(videoBytes.byteLength),
        "content-range": `bytes 0-${videoBytes.byteLength - 1}/${videoBytes.byteLength}`,
      },
      body: videoBytes,
    });
    if (!putRes.ok) {
      return {
        status: "failed",
        remotePostId: publishId,
        remoteUrl: null,
        errorMessage: `TikTok binary upload failed (${putRes.status})`,
      };
    }

    return {
      status: "inbox_draft",
      remotePostId: publishId,
      remoteUrl: "https://www.tiktok.com/creator-center/upload",
    };
  },

  async listRecentPosts(
    account: PlatformAccountRecord,
    limit = 10,
  ): Promise<RemotePost[]> {
    const accessToken = decryptToken(account.accessTokenEnc);
    const res = await fetch(
      "https://open.tiktokapis.com/v2/video/list/?fields=id,title,video_description,share_url,cover_image_url,create_time,view_count,like_count,comment_count",
      {
        method: "POST",
        headers: {
          authorization: `Bearer ${accessToken}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({ max_count: limit }),
      },
    );
    if (!res.ok) return [];
    const json = (await res.json()) as {
      data?: {
        videos?: Array<{
          id: string;
          title?: string;
          video_description?: string;
          share_url?: string;
          cover_image_url?: string;
          create_time?: number;
          view_count?: number;
          like_count?: number;
          comment_count?: number;
        }>;
      };
    };
    return (json.data?.videos ?? []).map((v) => ({
      platform: "tiktok",
      remotePostId: v.id,
      title: v.title || "TikTok Video",
      caption: v.video_description || v.title || "",
      remoteUrl: v.share_url || `https://www.tiktok.com/`,
      thumbnailUrl: v.cover_image_url ?? null,
      publishedAt: v.create_time
        ? new Date(v.create_time * 1000).toISOString()
        : new Date().toISOString(),
      metrics: {
        views: v.view_count,
        likes: v.like_count,
        comments: v.comment_count,
      },
    }));
  },

  async listComments(): Promise<PlatformComment[]> {
    // TikTok public v2 API does not expose general comment listing for creator apps.
    return [];
  },

  async postComment(
    account: PlatformAccountRecord,
    remotePostId: string,
  ): Promise<PostCommentResult> {
    const handle = account.handle.startsWith("@")
      ? account.handle
      : `@${account.handle}`;
    return {
      supported: false,
      errorCode: "UNSUPPORTED_BY_PLATFORM",
      errorMessage:
        "TikTok's public v2 API does not support posting comments from third-party apps. Open the video in TikTok to comment.",
      externalUrl: `https://www.tiktok.com/${handle}/video/${remotePostId}`,
    };
  },
};
