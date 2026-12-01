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
} from "./types";

const GRAPH_BASE = "https://graph.facebook.com/v21.0";
const FB_SCOPES = [
  "pages_show_list",
  "pages_read_engagement",
  "pages_manage_posts",
];

function getRedirectUri(): string {
  return `${getEnv().appUrl}/api/oauth/facebook/callback`;
}

export const facebookAdapter: PlatformAdapter = {
  platform: "facebook",
  capabilities: {
    platform: "facebook",
    label: "Facebook Reels",
    tier: "primary",
    supportsDirectPublish: true,
    supportsCommenting: true,
    publishModeNote: "Publishes Reels to your connected Facebook Page",
  },

  isConfigured(): boolean {
    const { meta } = getEnv();
    return Boolean(meta.appId && meta.appSecret);
  },

  getAuthUrl(state: string): string {
    const { meta } = getEnv();
    const params = new URLSearchParams({
      client_id: meta.appId,
      redirect_uri: getRedirectUri(),
      scope: FB_SCOPES.join(","),
      response_type: "code",
      state,
    });
    return `https://www.facebook.com/v21.0/dialog/oauth?${params.toString()}`;
  },

  async exchangeCode(code: string): Promise<OAuthExchangeResult> {
    const { meta } = getEnv();
    const tokenRes = await fetch(
      `${GRAPH_BASE}/oauth/access_token?` +
        new URLSearchParams({
          client_id: meta.appId,
          client_secret: meta.appSecret,
          redirect_uri: getRedirectUri(),
          code,
        }).toString(),
    );
    if (!tokenRes.ok) {
      throw new Error(`Facebook token exchange failed (${tokenRes.status})`);
    }
    const userToken = (await tokenRes.json()) as {
      access_token: string;
      expires_in?: number;
    };

    const pagesRes = await fetch(
      `${GRAPH_BASE}/me/accounts?fields=id,name,access_token,picture{url}&access_token=${encodeURIComponent(userToken.access_token)}`,
    );
    if (!pagesRes.ok) {
      throw new Error(`Facebook Pages lookup failed (${pagesRes.status})`);
    }
    const pagesJson = (await pagesRes.json()) as {
      data?: Array<{
        id: string;
        name: string;
        access_token: string;
        picture?: { data?: { url?: string } };
      }>;
    };
    const page = pagesJson.data?.[0];
    if (!page) {
      throw new Error("No Facebook Page found for this Meta account.");
    }

    return {
      accountExternalId: page.id,
      displayName: page.name,
      handle: page.name,
      avatarUrl: page.picture?.data?.url ?? null,
      accessToken: page.access_token,
      refreshToken: null,
      expiresInSec: null,
      scopes: FB_SCOPES,
      metadata: { pageId: page.id },
    };
  },

  async publishReel(
    account: PlatformAccountRecord,
    media: MediaAssetRecord,
    formatted: FormattedPlatformPost,
  ): Promise<PublishResult> {
    const pageToken = decryptToken(account.accessTokenEnc);
    const pageId = String(account.metadata.pageId ?? account.accountExternalId);

    const startRes = await fetch(`${GRAPH_BASE}/${pageId}/video_reels`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        upload_phase: "start",
        access_token: pageToken,
      }),
    });
    if (!startRes.ok) {
      return {
        status: "failed",
        remotePostId: null,
        remoteUrl: null,
        errorMessage: `Facebook Reels start phase failed (${startRes.status})`,
      };
    }
    const started = (await startRes.json()) as {
      video_id?: string;
      upload_url?: string;
    };
    if (!started.video_id || !started.upload_url) {
      return {
        status: "failed",
        remotePostId: null,
        remoteUrl: null,
        errorMessage: "Facebook Reels start response missing video_id or upload_url",
      };
    }

    const uploadRes = await fetch(started.upload_url, {
      method: "POST",
      headers: {
        Authorization: `OAuth ${pageToken}`,
        file_url: media.publicUrl,
      },
    });
    if (!uploadRes.ok) {
      return {
        status: "failed",
        remotePostId: started.video_id,
        remoteUrl: null,
        errorMessage: `Facebook Reels media ingestion failed (${uploadRes.status})`,
      };
    }

    const finishRes = await fetch(`${GRAPH_BASE}/${pageId}/video_reels`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        upload_phase: "finish",
        video_id: started.video_id,
        video_state: "PUBLISHED",
        description: formatted.caption,
        access_token: pageToken,
      }),
    });
    if (!finishRes.ok) {
      return {
        status: "failed",
        remotePostId: started.video_id,
        remoteUrl: null,
        errorMessage: `Facebook Reels publish finish failed (${finishRes.status})`,
      };
    }

    return {
      status: "published",
      remotePostId: started.video_id,
      remoteUrl: `https://www.facebook.com/reel/${started.video_id}`,
    };
  },

  async listRecentPosts(
    account: PlatformAccountRecord,
    limit = 10,
  ): Promise<RemotePost[]> {
    const pageToken = decryptToken(account.accessTokenEnc);
    const pageId = String(account.metadata.pageId ?? account.accountExternalId);
    const res = await fetch(
      `${GRAPH_BASE}/${pageId}/video_reels?fields=id,description,permalink_url,created_time,picture&limit=${limit}&access_token=${encodeURIComponent(pageToken)}`,
    );
    if (!res.ok) return [];
    const json = (await res.json()) as {
      data?: Array<{
        id: string;
        description?: string;
        permalink_url?: string;
        created_time?: string;
        picture?: string;
      }>;
    };
    return (json.data ?? []).map((item) => ({
      platform: "facebook",
      remotePostId: item.id,
      title: (item.description ?? "Facebook Reel").split("\n")[0].slice(0, 60),
      caption: item.description ?? "",
      remoteUrl:
        item.permalink_url ?? `https://www.facebook.com/reel/${item.id}`,
      thumbnailUrl: item.picture ?? null,
      publishedAt: item.created_time ?? new Date().toISOString(),
    }));
  },

  async listComments(
    account: PlatformAccountRecord,
    remotePostId: string,
  ): Promise<PlatformComment[]> {
    const pageToken = decryptToken(account.accessTokenEnc);
    const res = await fetch(
      `${GRAPH_BASE}/${remotePostId}/comments?fields=id,message,from,created_time&access_token=${encodeURIComponent(pageToken)}`,
    );
    if (!res.ok) return [];
    const json = (await res.json()) as {
      data?: Array<{
        id: string;
        message?: string;
        from?: { name?: string };
        created_time?: string;
      }>;
    };
    return (json.data ?? []).map((item) => ({
      id: item.id,
      platform: "facebook",
      remotePostId,
      authorName: item.from?.name ?? "Facebook user",
      text: item.message ?? "",
      publishedAt: item.created_time ?? new Date().toISOString(),
    }));
  },

  async postComment(
    account: PlatformAccountRecord,
    remotePostId: string,
    text: string,
    parentCommentId?: string,
  ): Promise<PostCommentResult> {
    const pageToken = decryptToken(account.accessTokenEnc);
    const targetId = parentCommentId ?? remotePostId;
    const res = await fetch(`${GRAPH_BASE}/${targetId}/comments`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        message: text,
        access_token: pageToken,
      }),
    });
    if (!res.ok) {
      return {
        supported: true,
        errorCode: "API_ERROR",
        errorMessage: `Facebook comment failed (${res.status})`,
      };
    }
    const json = (await res.json()) as { id?: string };
    return {
      supported: true,
      comment: {
        id: json.id ?? "fb_comment",
        platform: "facebook",
        remotePostId,
        authorName: account.displayName,
        text,
        publishedAt: new Date().toISOString(),
      },
    };
  },
};
