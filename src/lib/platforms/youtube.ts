import { decryptToken } from "@/lib/crypto";
import { getEnv } from "@/lib/env";
import { describeApiError } from "./http";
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

const YOUTUBE_SCOPES = [
  "https://www.googleapis.com/auth/youtube.upload",
  "https://www.googleapis.com/auth/youtube.force-ssl",
];

function getRedirectUri(): string {
  return `${getEnv().appUrl}/api/oauth/youtube/callback`;
}

export const youtubeAdapter: PlatformAdapter = {
  platform: "youtube",
  capabilities: {
    platform: "youtube",
    label: "YouTube Shorts",
    tier: "primary",
    supportsDirectPublish: true,
    supportsCommenting: true,
    publishModeNote: "Direct Shorts upload via YouTube Data API v3",
  },

  isConfigured(): boolean {
    const { google } = getEnv();
    return Boolean(google.clientId && google.clientSecret);
  },

  getAuthUrl(state: string, codeChallenge?: string): string {
    const { google } = getEnv();
    const params = new URLSearchParams({
      client_id: google.clientId,
      redirect_uri: getRedirectUri(),
      response_type: "code",
      scope: YOUTUBE_SCOPES.join(" "),
      access_type: "offline",
      prompt: "consent",
      state,
    });
    if (codeChallenge) {
      params.set("code_challenge", codeChallenge);
      params.set("code_challenge_method", "S256");
    }
    return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
  },

  async exchangeCode(
    code: string,
    codeVerifier?: string,
  ): Promise<OAuthExchangeResult> {
    const { google } = getEnv();
    const body = new URLSearchParams({
      code,
      client_id: google.clientId,
      client_secret: google.clientSecret,
      redirect_uri: getRedirectUri(),
      grant_type: "authorization_code",
    });
    if (codeVerifier) body.set("code_verifier", codeVerifier);

    const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body,
    });
    if (!tokenRes.ok) {
      const errBody = (await tokenRes.json().catch(() => ({}))) as {
        error?: string;
        error_description?: string;
      };
      const detail = errBody.error_description || errBody.error || "";
      throw new Error(
        `Google token exchange failed (${tokenRes.status})${detail ? `: ${detail}` : ""}`,
      );
    }
    const tokenJson = (await tokenRes.json()) as {
      access_token: string;
      refresh_token?: string;
      expires_in?: number;
      scope?: string;
    };

    const channelRes = await fetch(
      "https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true",
      {
        headers: { authorization: `Bearer ${tokenJson.access_token}` },
      },
    );
    if (!channelRes.ok) {
      throw new Error(await describeApiError("YouTube channel lookup failed", channelRes));
    }
    const channelJson = (await channelRes.json()) as {
      items?: Array<{
        id: string;
        snippet?: {
          title?: string;
          customUrl?: string;
          thumbnails?: { default?: { url?: string } };
        };
      }>;
    };
    const channel = channelJson.items?.[0];
    if (!channel) {
      throw new Error("No YouTube channel found for this Google account");
    }

    return {
      accountExternalId: channel.id,
      displayName: channel.snippet?.title ?? "YouTube Channel",
      handle: channel.snippet?.customUrl ?? channel.id,
      avatarUrl: channel.snippet?.thumbnails?.default?.url ?? null,
      accessToken: tokenJson.access_token,
      refreshToken: tokenJson.refresh_token ?? null,
      expiresInSec: tokenJson.expires_in ?? 3600,
      scopes: (tokenJson.scope ?? "").split(" ").filter(Boolean),
      metadata: { channelId: channel.id },
    };
  },

  async refreshToken(refreshToken: string): Promise<TokenRefreshResult> {
    const { google } = getEnv();
    const res = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: google.clientId,
        client_secret: google.clientSecret,
        refresh_token: refreshToken,
        grant_type: "refresh_token",
      }),
    });
    if (!res.ok) {
      throw new Error(await describeApiError("Google token refresh failed", res));
    }
    const json = (await res.json()) as {
      access_token: string;
      expires_in?: number;
    };
    return {
      accessToken: json.access_token,
      refreshToken: null,
      expiresInSec: json.expires_in ?? 3600,
    };
  },

  async publishReel(
    account: PlatformAccountRecord,
    media: MediaAssetRecord,
    formatted: FormattedPlatformPost,
  ): Promise<PublishResult> {
    const accessToken = decryptToken(account.accessTokenEnc);
    const mediaRes = await fetch(media.publicUrl);
    if (!mediaRes.ok) {
      return {
        status: "failed",
        remotePostId: null,
        remoteUrl: null,
        errorMessage: `Failed to fetch staged media (${mediaRes.status})`,
      };
    }
    const videoBytes = new Uint8Array(await mediaRes.arrayBuffer());

    const initRes = await fetch(
      "https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status",
      {
        method: "POST",
        headers: {
          authorization: `Bearer ${accessToken}`,
          "content-type": "application/json; charset=UTF-8",
          "x-upload-content-type": media.mimeType || "video/mp4",
          "x-upload-content-length": String(videoBytes.byteLength),
        },
        body: JSON.stringify({
          snippet: {
            title: formatted.title || "Untitled Short",
            description: formatted.caption,
            tags: formatted.hashtags,
            categoryId: "22",
          },
          status: {
            privacyStatus: formatted.privacy,
            selfDeclaredMadeForKids: false,
          },
        }),
      },
    );

    const uploadUrl = initRes.headers.get("location");
    if (!initRes.ok || !uploadUrl) {
      return {
        status: "failed",
        remotePostId: null,
        remoteUrl: null,
        errorMessage: await describeApiError("YouTube upload init failed", initRes),
      };
    }

    const putRes = await fetch(uploadUrl, {
      method: "PUT",
      headers: {
        "content-type": media.mimeType || "video/mp4",
        "content-length": String(videoBytes.byteLength),
      },
      body: videoBytes,
    });
    if (!putRes.ok) {
      return {
        status: "failed",
        remotePostId: null,
        remoteUrl: null,
        errorMessage: await describeApiError("YouTube binary upload failed", putRes),
      };
    }

    const uploaded = (await putRes.json()) as { id?: string };
    if (!uploaded.id) {
      return {
        status: "failed",
        remotePostId: null,
        remoteUrl: null,
        errorMessage: "YouTube upload succeeded without returning a video ID",
      };
    }

    return {
      status: "published",
      remotePostId: uploaded.id,
      remoteUrl: `https://youtube.com/shorts/${uploaded.id}`,
    };
  },

  async listRecentPosts(
    account: PlatformAccountRecord,
    limit = 10,
  ): Promise<RemotePost[]> {
    const accessToken = decryptToken(account.accessTokenEnc);
    const res = await fetch(
      `https://www.googleapis.com/youtube/v3/search?part=snippet&forMine=true&type=video&order=date&maxResults=${limit}`,
      { headers: { authorization: `Bearer ${accessToken}` } },
    );
    if (!res.ok) return [];
    const json = (await res.json()) as {
      items?: Array<{
        id?: { videoId?: string };
        snippet?: {
          title?: string;
          description?: string;
          publishedAt?: string;
          thumbnails?: { medium?: { url?: string } };
        };
      }>;
    };
    return (json.items ?? [])
      .filter((item) => item.id?.videoId)
      .map((item) => ({
        platform: "youtube",
        remotePostId: item.id!.videoId!,
        title: item.snippet?.title ?? "Untitled Short",
        caption: item.snippet?.description ?? "",
        remoteUrl: `https://youtube.com/shorts/${item.id!.videoId!}`,
        thumbnailUrl: item.snippet?.thumbnails?.medium?.url ?? null,
        publishedAt: item.snippet?.publishedAt ?? new Date().toISOString(),
      }));
  },

  async listComments(
    account: PlatformAccountRecord,
    remotePostId: string,
  ): Promise<PlatformComment[]> {
    const accessToken = decryptToken(account.accessTokenEnc);
    const res = await fetch(
      `https://www.googleapis.com/youtube/v3/commentThreads?part=snippet&videoId=${encodeURIComponent(remotePostId)}&maxResults=25`,
      { headers: { authorization: `Bearer ${accessToken}` } },
    );
    if (!res.ok) return [];
    const json = (await res.json()) as {
      items?: Array<{
        snippet?: {
          topLevelComment?: {
            id?: string;
            snippet?: {
              authorDisplayName?: string;
              textDisplay?: string;
              publishedAt?: string;
            };
          };
        };
      }>;
    };
    return (json.items ?? [])
      .filter((item) => item.snippet?.topLevelComment?.id)
      .map((item) => {
        const top = item.snippet!.topLevelComment!;
        return {
          id: top.id!,
          platform: "youtube",
          remotePostId,
          authorName: top.snippet?.authorDisplayName ?? "Viewer",
          text: top.snippet?.textDisplay ?? "",
          publishedAt: top.snippet?.publishedAt ?? new Date().toISOString(),
        };
      });
  },

  async postComment(
    account: PlatformAccountRecord,
    remotePostId: string,
    text: string,
    parentCommentId?: string,
  ): Promise<PostCommentResult> {
    const accessToken = decryptToken(account.accessTokenEnc);
    const endpoint = parentCommentId
      ? "https://www.googleapis.com/youtube/v3/comments?part=snippet"
      : "https://www.googleapis.com/youtube/v3/commentThreads?part=snippet";

    const payload = parentCommentId
      ? { snippet: { parentId: parentCommentId, textOriginal: text } }
      : {
          snippet: {
            videoId: remotePostId,
            topLevelComment: { snippet: { textOriginal: text } },
          },
        };

    const res = await fetch(endpoint, {
      method: "POST",
      headers: {
        authorization: `Bearer ${accessToken}`,
        "content-type": "application/json",
      },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      return {
        supported: true,
        errorCode: "API_ERROR",
        errorMessage: await describeApiError("YouTube comment failed", res),
      };
    }

    const json = (await res.json()) as {
      id?: string;
      snippet?: {
        authorDisplayName?: string;
        textDisplay?: string;
        publishedAt?: string;
        topLevelComment?: {
          id?: string;
          snippet?: {
            authorDisplayName?: string;
            textDisplay?: string;
            publishedAt?: string;
          };
        };
      };
    };
    const top = json.snippet?.topLevelComment;
    return {
      supported: true,
      comment: {
        id: top?.id ?? json.id ?? "yt_comment",
        platform: "youtube",
        remotePostId,
        authorName:
          top?.snippet?.authorDisplayName ??
          json.snippet?.authorDisplayName ??
          account.displayName,
        text: top?.snippet?.textDisplay ?? json.snippet?.textDisplay ?? text,
        publishedAt:
          top?.snippet?.publishedAt ??
          json.snippet?.publishedAt ??
          new Date().toISOString(),
      },
    };
  },
};
