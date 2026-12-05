import { decryptToken } from "@/lib/crypto";
import { getEnv } from "@/lib/env";
import { describeApiError } from "./http";
import { last28Windows } from "@/lib/time";
import type { MediaAssetRecord, MetricValues, PlatformAccountRecord } from "@/lib/store/types";
import type { FormattedPlatformPost } from "./formatter";
import type {
  AccountMetrics,
  ManageResult,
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
  "https://www.googleapis.com/auth/yt-analytics.readonly", // channel 28-day totals
];

const YT_API = "https://www.googleapis.com/youtube/v3";

async function ytFetch(account: PlatformAccountRecord, url: string, init?: RequestInit) {
  const accessToken = decryptToken(account.accessTokenEnc);
  return fetch(url, {
    ...init,
    headers: { ...(init?.headers ?? {}), authorization: `Bearer ${accessToken}` },
  });
}

function num(v: string | number | undefined): number | undefined {
  if (v === undefined || v === null || v === "") return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
}

async function analyticsWindow(
  account: PlatformAccountRecord,
  start: string,
  end: string,
): Promise<MetricValues | undefined> {
  try {
    const res = await ytFetch(
      account,
      `https://youtubeanalytics.googleapis.com/v2/reports?ids=channel==MINE&startDate=${start}&endDate=${end}&metrics=views,likes,comments`,
    );
    if (!res.ok) return undefined; // scope not granted yet, or API not enabled
    const json = (await res.json()) as { rows?: number[][] };
    const row = json.rows?.[0];
    if (!row) return { views: 0, likes: 0, comments: 0 };
    return { views: row[0], likes: row[1], comments: row[2] };
  } catch {
    return undefined;
  }
}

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
    canEditTitle: true,
    canEditDescription: true,
    canDelete: true,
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
    // Uploads playlist costs 1 unit per call; search.list costs 100, which the cron would exhaust.
    const channel = await ytFetch(account, `${YT_API}/channels?part=contentDetails&mine=true`);
    if (!channel.ok) return [];
    const channelJson = (await channel.json()) as {
      items?: Array<{ contentDetails?: { relatedPlaylists?: { uploads?: string } } }>;
    };
    const uploads = channelJson.items?.[0]?.contentDetails?.relatedPlaylists?.uploads;
    if (!uploads) return [];
    const res = await ytFetch(
      account,
      `${YT_API}/playlistItems?part=snippet,contentDetails&playlistId=${encodeURIComponent(uploads)}&maxResults=${Math.min(limit, 50)}`,
    );
    if (!res.ok) return [];
    const json = (await res.json()) as {
      items?: Array<{
        snippet?: {
          title?: string;
          description?: string;
          publishedAt?: string;
          thumbnails?: { medium?: { url?: string } };
        };
        contentDetails?: { videoId?: string; videoPublishedAt?: string };
      }>;
    };
    return (json.items ?? [])
      .filter((item) => item.contentDetails?.videoId)
      .map((item) => {
        const videoId = item.contentDetails!.videoId!;
        return {
          platform: "youtube" as const,
          remotePostId: videoId,
          title: item.snippet?.title ?? "Untitled Short",
          caption: item.snippet?.description ?? "",
          remoteUrl: `https://youtube.com/shorts/${videoId}`,
          thumbnailUrl: item.snippet?.thumbnails?.medium?.url ?? null,
          publishedAt:
            item.contentDetails?.videoPublishedAt ??
            item.snippet?.publishedAt ??
            new Date().toISOString(),
        };
      });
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
  async getVideoStatus(account, remotePostId) {
    try {
      const res = await ytFetch(account, `${YT_API}/videos?part=id&id=${encodeURIComponent(remotePostId)}`);
      if (!res.ok) return "unknown";
      const json = (await res.json()) as { items?: unknown[] };
      return (json.items ?? []).length > 0 ? "live" : "missing";
    } catch {
      return "unknown";
    }
  },

  async getVideoMetrics(account, remotePostIds) {
    const out: Record<string, MetricValues> = {};
    for (let i = 0; i < remotePostIds.length; i += 50) {
      const batch = remotePostIds.slice(i, i + 50);
      try {
        const res = await ytFetch(
          account,
          `${YT_API}/videos?part=statistics&id=${batch.map(encodeURIComponent).join(",")}`,
        );
        if (!res.ok) continue;
        const json = (await res.json()) as {
          items?: Array<{ id: string; statistics?: Record<string, string> }>;
        };
        for (const item of json.items ?? []) {
          out[item.id] = {
            views: num(item.statistics?.viewCount),
            likes: num(item.statistics?.likeCount),
            comments: num(item.statistics?.commentCount),
          };
        }
      } catch {
        // leave this batch's videos without numbers
      }
    }
    return out;
  },

  async getAccountMetrics(account): Promise<AccountMetrics> {
    const lifetime: MetricValues = {};
    try {
      const res = await ytFetch(account, `${YT_API}/channels?part=statistics&mine=true`);
      if (res.ok) {
        const json = (await res.json()) as { items?: Array<{ statistics?: Record<string, string> }> };
        lifetime.views = num(json.items?.[0]?.statistics?.viewCount);
      }
    } catch {
      // lifetime stays empty
    }
    const { last, prev } = last28Windows();
    const [last28, prev28] = await Promise.all([
      analyticsWindow(account, last.start, last.end),
      analyticsWindow(account, prev.start, prev.end),
    ]);
    return { lifetime, last28, prev28 };
  },

  async updateVideo(account, remotePostId, patch): Promise<ManageResult> {
    const current = await ytFetch(
      account,
      `${YT_API}/videos?part=snippet,status&id=${encodeURIComponent(remotePostId)}`,
    );
    if (!current.ok) return { ok: false, error: await describeApiError("YouTube video lookup failed", current) };
    const json = (await current.json()) as {
      items?: Array<{
        snippet?: { title?: string; description?: string; tags?: string[]; categoryId?: string };
        status?: Record<string, unknown>;
      }>;
    };
    const item = json.items?.[0];
    if (!item?.snippet) return { ok: false, error: "Video not found on YouTube" };
    // videos.update replaces the whole snippet, so resend the fields we keep.
    const snippet = {
      title: patch.title ?? item.snippet.title,
      description: patch.description ?? item.snippet.description ?? "",
      tags: patch.tags ?? item.snippet.tags ?? [],
      categoryId: item.snippet.categoryId ?? "22",
    };
    const parts = patch.privacy ? "snippet,status" : "snippet";
    const res = await ytFetch(account, `${YT_API}/videos?part=${parts}`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        id: remotePostId,
        snippet,
        ...(patch.privacy ? { status: { ...item.status, privacyStatus: patch.privacy } } : {}),
      }),
    });
    if (!res.ok) return { ok: false, error: await describeApiError("YouTube update failed", res) };
    return { ok: true };
  },

  async deleteVideo(account, remotePostId): Promise<ManageResult> {
    const res = await ytFetch(account, `${YT_API}/videos?id=${encodeURIComponent(remotePostId)}`, {
      method: "DELETE",
    });
    if (!res.ok) return { ok: false, error: await describeApiError("YouTube delete failed", res) };
    return { ok: true };
  },
};
