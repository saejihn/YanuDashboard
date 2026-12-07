import { decryptToken, encryptToken } from "@/lib/crypto";
import { getEnv } from "@/lib/env";
import { describeApiError } from "./http";
import {
  graphErrorText,
  graphFetch,
  isNotFound,
  pickMetrics,
  sumInsights,
} from "./meta-graph";
import { last28Windows } from "@/lib/time";
import type { MediaAssetRecord, MetricValues, PlatformAccountRecord } from "@/lib/store/types";
import { truncateText, type FormattedPlatformPost } from "./formatter";
import { mapLimit } from "@/lib/concurrency";

import type {
  AccountMetrics,
  BoundAccountOption,
  ManageResult,
  OAuthExchangeResult,
  PlatformAdapter,
  PlatformComment,
  PostCommentResult,
  PublishResult,
  RemotePost,
} from "./types";

/** Per-video metric calls in flight at once; keeps well inside Meta's rate limits. */
const META_METRICS_CONCURRENCY = 6;
const GRAPH_BASE = "https://graph.facebook.com/v23.0";
const FB_SCOPES = [
  "pages_show_list",
  "pages_read_engagement",
  "pages_manage_posts",
  "pages_read_user_content", // read comments on Page Reels
  "pages_manage_engagement", // reply to comments as the Page
  "business_management", // Pages owned through a Business portfolio
  "read_insights", // Reel plays and Page video views
];

function getRedirectUri(): string {
  return `${getEnv().appUrl}/api/oauth/facebook/callback`;
}

function pageAuth(account: PlatformAccountRecord) {
  return {
    token: encodeURIComponent(decryptToken(account.accessTokenEnc)),
    pageId: String(account.metadata.pageId ?? account.accountExternalId),
  };
}

// shortcut: Page video views via the page_video_views insight; Meta is retiring some Page metrics, swap to page_media_view if this starts returning errors.
async function pageVideoViews(account: PlatformAccountRecord, since: string, until: string): Promise<MetricValues | undefined> {
  const { token, pageId } = pageAuth(account);
  const r = await graphFetch<{ data?: Parameters<typeof sumInsights>[0] }>(
    `${GRAPH_BASE}/${pageId}/insights?metric=page_video_views&period=day&since=${since}&until=${until}&access_token=${token}`,
  );
  if (!r.ok) return undefined;
  return pickMetrics(sumInsights(r.data?.data), { views: "page_video_views" });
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
    canEditTitle: false,
    canEditDescription: true,
    canDelete: true,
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
      response_type: "code",
      state,
    });
    // Facebook Login for Business requires `config_id` without `scope`.
    if (meta.configId) {
      params.set("config_id", meta.configId);
      params.set("override_default_response_type", "true");
    } else {
      params.set("scope", FB_SCOPES.join(","));
    }
    return `https://www.facebook.com/v23.0/dialog/oauth?${params.toString()}`;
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
      const errBody = (await tokenRes.json().catch(() => ({}))) as {
        error?: { message?: string };
      };
      const detail = errBody.error?.message || "";
      throw new Error(
        `Facebook token exchange failed (${tokenRes.status})${detail ? `: ${detail}` : ""}`,
      );
    }
    const shortToken = (await tokenRes.json()) as {
      access_token: string;
      expires_in?: number;
    };

    // Page tokens derived from a long-lived user token never expire; from a short-lived one they die in ~1h.
    const longRes = await fetch(
      `${GRAPH_BASE}/oauth/access_token?` +
        new URLSearchParams({
          grant_type: "fb_exchange_token",
          client_id: meta.appId,
          client_secret: meta.appSecret,
          fb_exchange_token: shortToken.access_token,
        }).toString(),
    );
    if (!longRes.ok) {
      throw new Error(await describeApiError("Facebook long-lived token exchange failed", longRes));
    }
    const userToken = (await longRes.json()) as { access_token: string };

    const pagesRes = await fetch(
      `${GRAPH_BASE}/me/accounts?fields=id,name,access_token,tasks,picture{url}&limit=100&access_token=${encodeURIComponent(userToken.access_token)}`,
    );
    if (!pagesRes.ok) {
      throw new Error(await describeApiError("Facebook Pages lookup failed", pagesRes));
    }
    const pagesJson = (await pagesRes.json()) as {
      data?: Array<{
        id: string;
        name: string;
        access_token?: string;
        tasks?: string[];
        picture?: { data?: { url?: string } };
      }>;
    };
    const pages = pagesJson.data ?? [];
    if (pages.length === 0) {
      throw new Error("No Facebook Page found for this Meta account.");
    }

    const pageTokensEnc: Record<string, string> = {};
    const availableAccounts: BoundAccountOption[] = pages.map((p) => {
      const hasTask =
        !p.tasks ||
        p.tasks.includes("CREATE_CONTENT") ||
        p.tasks.includes("MANAGE");
      const hasToken = Boolean(p.access_token);
      const canPost = hasTask && hasToken;
      if (canPost && p.access_token) {
        pageTokensEnc[p.id] = encryptToken(p.access_token);
      }
      return {
        id: p.id,
        displayName: p.name,
        handle: p.name,
        avatarUrl: p.picture?.data?.url ?? null,
        linkedPageId: p.id,
        linkedPageName: p.name,
        canPost,
        reason: !hasToken
          ? "No Page access token returned by Meta."
          : !hasTask
            ? "Your Meta role on this Page is missing CREATE_CONTENT permission."
            : undefined,
      };
    });

    const selectedMeta =
      availableAccounts.find((a) => a.canPost) ?? availableAccounts[0];
    const page = pages.find((p) => p.id === selectedMeta.id) ?? pages[0];
    if (!page.access_token) {
      throw new Error(
        "Found Facebook Pages, but none returned a Page access token for posting.",
      );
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
      metadata: {
        pageId: page.id,
        availableAccounts,
        pageTokensEnc,
      },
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
        errorMessage: await describeApiError("Facebook Reels start phase failed", startRes),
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
        errorMessage: await describeApiError("Facebook Reels media ingestion failed", uploadRes),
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
        errorMessage: await describeApiError("Facebook Reels publish finish failed", finishRes),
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
      `${GRAPH_BASE}/${pageId}/video_reels?fields=id,description,permalink_url,created_time,picture&limit=${Math.min(limit, 50)}&access_token=${encodeURIComponent(pageToken)}`,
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
      title: truncateText((item.description ?? "Facebook Reel").split("\n")[0], 60),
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
        errorMessage: await describeApiError("Facebook comment failed", res),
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
  async getVideoStatus(account, remotePostId) {
    const { token, pageId } = pageAuth(account);
    const video = await graphFetch(`${GRAPH_BASE}/${encodeURIComponent(remotePostId)}?fields=id&access_token=${token}`);
    if (video.ok) return "live";
    if (!isNotFound(video)) return "unknown";
    // Code 100 also comes back when the token lost access; only trust it if the Page is still readable.
    const page = await graphFetch(`${GRAPH_BASE}/${pageId}?fields=id&access_token=${token}`);
    return page.ok ? "missing" : "unknown";
  },

  async getVideoMetrics(account, remotePostIds) {
    const { token } = pageAuth(account);
    const out: Record<string, MetricValues> = {};
    await mapLimit(remotePostIds, META_METRICS_CONCURRENCY, async (id) => {
      const vid = encodeURIComponent(id);
      const [counts, plays] = await Promise.all([
        graphFetch<{
          views?: number;
          likes?: { summary?: { total_count?: number } };
          comments?: { summary?: { total_count?: number } };
        }>(
          `${GRAPH_BASE}/${vid}?fields=views,likes.summary(true).limit(0),comments.summary(true).limit(0)&access_token=${token}`,
        ),
        graphFetch<{ data?: Parameters<typeof sumInsights>[0] }>(
          `${GRAPH_BASE}/${vid}/video_insights?metric=blue_reels_play_count&access_token=${token}`,
        ),
      ]);
      const reelPlays = plays.ok ? pickMetrics(sumInsights(plays.data?.data), { views: "blue_reels_play_count" }) : {};
      out[id] = {
        // Video nodes expose likes, not reactions (reactions is a Post edge).
        likes: counts.data?.likes?.summary?.total_count,
        comments: counts.data?.comments?.summary?.total_count,
        // `views` is the count Facebook itself shows; Reels plays is older and lower, and missing for some videos.
        views: counts.data?.views ?? reelPlays.views,
      };
    });
    return out;
  },

  async getAccountMetrics(account): Promise<AccountMetrics> {
    const { last, prev } = last28Windows();
    const [last28, prev28] = await Promise.all([
      pageVideoViews(account, last.start, last.end),
      pageVideoViews(account, prev.start, prev.end),
    ]);
    // Graph has no lifetime Page video total; the metrics service falls back to per-video sums.
    return { lifetime: {}, last28, prev28 };
  },

  async updateVideo(account, remotePostId, patch): Promise<ManageResult> {
    if (patch.description === undefined) {
      return { ok: false, unsupported: true, error: "Facebook only allows editing the description" };
    }
    const { token } = pageAuth(account);
    const r = await graphFetch(`${GRAPH_BASE}/${encodeURIComponent(remotePostId)}`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: `description=${encodeURIComponent(patch.description)}&access_token=${token}`,
    });
    return r.ok ? { ok: true } : { ok: false, error: graphErrorText("Facebook update failed", r) };
  },

  async deleteVideo(account, remotePostId): Promise<ManageResult> {
    const { token } = pageAuth(account);
    const r = await graphFetch(`${GRAPH_BASE}/${encodeURIComponent(remotePostId)}?access_token=${token}`, {
      method: "DELETE",
    });
    return r.ok ? { ok: true } : { ok: false, error: graphErrorText("Facebook delete failed", r) };
  },
};
