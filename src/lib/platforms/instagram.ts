import { decryptToken } from "@/lib/crypto";
import { getEnv } from "@/lib/env";
import { describeApiError } from "./http";
import {
  graphErrorText,
  graphFetch,
  isNotFound,
  isPermissionError,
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
const META_IG_SCOPES = [
  "instagram_basic",
  "instagram_content_publish",
  "instagram_manage_comments",
  "pages_show_list",
  "pages_read_engagement",
  "business_management", // Pages owned through a Business portfolio
  "instagram_manage_insights", // views, reach, shares, saves
];

function getRedirectUri(): string {
  return `${getEnv().appUrl}/api/oauth/instagram/callback`;
}

function igAuth(account: PlatformAccountRecord) {
  return {
    token: encodeURIComponent(decryptToken(account.accessTokenEnc)),
    igUserId: String(account.metadata.igUserId ?? account.accountExternalId),
  };
}

const IG_ACCOUNT_METRICS = { views: "views", reach: "reach", likes: "likes", comments: "comments", shares: "shares", saves: "saves" } as const;

async function igAccountWindow(account: PlatformAccountRecord, since: string, until: string): Promise<MetricValues | undefined> {
  const { token, igUserId } = igAuth(account);
  const r = await graphFetch<{ data?: Parameters<typeof sumInsights>[0] }>(
    `${GRAPH_BASE}/${igUserId}/insights?metric=${Object.values(IG_ACCOUNT_METRICS).join(",")}&period=day&metric_type=total_value&since=${since}&until=${until}&access_token=${token}`,
  );
  if (!r.ok) return undefined;
  return pickMetrics(sumInsights(r.data?.data), IG_ACCOUNT_METRICS);
}

export const instagramAdapter: PlatformAdapter = {
  platform: "instagram",
  capabilities: {
    platform: "instagram",
    label: "Instagram Reels",
    tier: "primary",
    supportsDirectPublish: true,
    supportsCommenting: true,
    publishModeNote:
      "Requires Business/Creator account linked to a Facebook Page and a public HTTPS video URL",
    canEditTitle: false,
    canEditDescription: false,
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
      params.set("scope", META_IG_SCOPES.join(","));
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
        `Meta token exchange failed (${tokenRes.status})${detail ? `: ${detail}` : ""}`,
      );
    }
    const shortToken = (await tokenRes.json()) as {
      access_token: string;
      expires_in?: number;
    };

    // Exchange for long-lived user token (~60 days)
    const longRes = await fetch(
      `${GRAPH_BASE}/oauth/access_token?` +
        new URLSearchParams({
          grant_type: "fb_exchange_token",
          client_id: meta.appId,
          client_secret: meta.appSecret,
          fb_exchange_token: shortToken.access_token,
        }).toString(),
    );
    const tokenJson = longRes.ok
      ? ((await longRes.json()) as { access_token: string; expires_in?: number })
      : shortToken;

    const pagesRes = await fetch(
      `${GRAPH_BASE}/me/accounts?fields=id,name,tasks,instagram_business_account{id,username,name,profile_picture_url}&limit=100&access_token=${encodeURIComponent(tokenJson.access_token)}`,
    );
    if (!pagesRes.ok) {
      throw new Error(await describeApiError("Failed to list Facebook Pages for Instagram", pagesRes));
    }
    const pagesJson = (await pagesRes.json()) as {
      data?: Array<{
        id: string;
        name: string;
        tasks?: string[];
        instagram_business_account?: {
          id: string;
          username?: string;
          name?: string;
          profile_picture_url?: string;
        };
      }>;
    };

    const pages = pagesJson.data ?? [];
    const availableAccounts: BoundAccountOption[] = pages.map((p) => {
      const ig = p.instagram_business_account;
      const hasTask =
        !p.tasks ||
        p.tasks.includes("CREATE_CONTENT") ||
        p.tasks.includes("MANAGE");

      if (!ig) {
        return {
          id: `unlinked_page_${p.id}`,
          displayName: p.name,
          handle: "No Instagram linked",
          avatarUrl: null,
          linkedPageId: p.id,
          linkedPageName: p.name,
          canPost: false,
          reason:
            "No Instagram Business or Creator account is linked to this Facebook Page.",
        };
      }

      return {
        id: ig.id,
        displayName: ig.name ?? ig.username ?? "Instagram Account",
        handle: ig.username ? `@${ig.username}` : ig.id,
        avatarUrl: ig.profile_picture_url ?? null,
        linkedPageId: p.id,
        linkedPageName: p.name,
        canPost: hasTask,
        reason: hasTask
          ? undefined
          : "Linked Facebook Page is missing CREATE_CONTENT permission.",
      };
    });

    const eligible = availableAccounts.find((a) => a.canPost);
    const firstWithIg = availableAccounts.find(
      (a) => !a.id.startsWith("unlinked_page_"),
    );
    const chosen = eligible ?? firstWithIg;
    if (!chosen) {
      throw new Error(
        "No Instagram Business or Creator account linked to a Facebook Page was found.",
      );
    }

    return {
      accountExternalId: chosen.id,
      displayName: chosen.displayName,
      handle: chosen.handle,
      avatarUrl: chosen.avatarUrl,
      accessToken: tokenJson.access_token,
      refreshToken: null,
      expiresInSec: tokenJson.expires_in ?? 60 * 60 * 24 * 60,
      scopes: META_IG_SCOPES,
      metadata: {
        igUserId: chosen.id,
        linkedPageId: chosen.linkedPageId,
        availableAccounts,
      },
    };
  },

  async publishReel(
    account: PlatformAccountRecord,
    media: MediaAssetRecord,
    formatted: FormattedPlatformPost,
  ): Promise<PublishResult> {
    const accessToken = decryptToken(account.accessTokenEnc);
    const igUserId = String(
      account.metadata.igUserId ?? account.accountExternalId,
    );

    const createRes = await fetch(`${GRAPH_BASE}/${igUserId}/media`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        media_type: "REELS",
        video_url: media.publicUrl,
        caption: formatted.caption,
        share_to_feed: "true",
        access_token: accessToken,
      }),
    });
    if (!createRes.ok) {
      return {
        status: "failed",
        remotePostId: null,
        remoteUrl: null,
        errorMessage: await describeApiError("Instagram container creation failed", createRes),
      };
    }
    const created = (await createRes.json()) as { id?: string };
    if (!created.id) {
      return {
        status: "failed",
        remotePostId: null,
        remoteUrl: null,
        errorMessage: "Instagram did not return a container ID",
      };
    }

    // Container processing happens asynchronously on Meta's servers;
    // pollAndAdvancePostStatus() will call checkPublishStatus() to finalize.
    return {
      status: "processing",
      remotePostId: created.id,
      remoteUrl: null,
    };
  },

  async checkPublishStatus(
    account: PlatformAccountRecord,
    remoteContainerId: string,
  ): Promise<PublishResult> {
    const accessToken = decryptToken(account.accessTokenEnc);
    const igUserId = String(
      account.metadata.igUserId ?? account.accountExternalId,
    );

    const statusRes = await fetch(
      `${GRAPH_BASE}/${remoteContainerId}?fields=status_code,status&access_token=${encodeURIComponent(accessToken)}`,
    );
    if (!statusRes.ok) {
      return {
        status: "failed",
        remotePostId: remoteContainerId,
        remoteUrl: null,
        errorMessage: await describeApiError("Instagram status check failed", statusRes),
      };
    }
    const statusJson = (await statusRes.json()) as {
      status_code?: string;
      status?: string;
    };

    if (statusJson.status_code === "ERROR" || statusJson.status_code === "EXPIRED") {
      return {
        status: "failed",
        remotePostId: remoteContainerId,
        remoteUrl: null,
        errorMessage: statusJson.status || `Instagram container ${statusJson.status_code}`,
      };
    }

    if (statusJson.status_code !== "FINISHED") {
      return {
        status: "processing",
        remotePostId: remoteContainerId,
        remoteUrl: null,
      };
    }

    const pubRes = await fetch(`${GRAPH_BASE}/${igUserId}/media_publish`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        creation_id: remoteContainerId,
        access_token: accessToken,
      }),
    });
    if (!pubRes.ok) {
      return {
        status: "failed",
        remotePostId: remoteContainerId,
        remoteUrl: null,
        errorMessage: await describeApiError("Instagram media_publish failed", pubRes),
      };
    }
    const published = (await pubRes.json()) as { id?: string };
    const mediaId = published.id ?? remoteContainerId;

    let permalink = `https://www.instagram.com/reel/${mediaId}/`;
    const linkRes = await fetch(
      `${GRAPH_BASE}/${mediaId}?fields=permalink&access_token=${encodeURIComponent(accessToken)}`,
    );
    if (linkRes.ok) {
      const linkJson = (await linkRes.json()) as { permalink?: string };
      if (linkJson.permalink) permalink = linkJson.permalink;
    }

    return {
      status: "published",
      remotePostId: mediaId,
      remoteUrl: permalink,
    };
  },

  async listRecentPosts(
    account: PlatformAccountRecord,
    limit = 10,
  ): Promise<RemotePost[]> {
    const accessToken = decryptToken(account.accessTokenEnc);
    const igUserId = String(
      account.metadata.igUserId ?? account.accountExternalId,
    );
    const res = await fetch(
      `${GRAPH_BASE}/${igUserId}/media?fields=id,caption,permalink,thumbnail_url,timestamp,comments_count,like_count&limit=${Math.min(limit, 50)}&access_token=${encodeURIComponent(accessToken)}`,
    );
    if (!res.ok) return [];
    const json = (await res.json()) as {
      data?: Array<{
        id: string;
        caption?: string;
        permalink?: string;
        thumbnail_url?: string;
        timestamp?: string;
        comments_count?: number;
        like_count?: number;
      }>;
    };
    return (json.data ?? []).map((item) => ({
      platform: "instagram",
      remotePostId: item.id,
      title: truncateText((item.caption ?? "Instagram Reel").split("\n")[0], 60),
      caption: item.caption ?? "",
      remoteUrl: item.permalink ?? `https://www.instagram.com/reel/${item.id}/`,
      thumbnailUrl: item.thumbnail_url ?? null,
      publishedAt: item.timestamp ?? new Date().toISOString(),
      metrics: {
        likes: item.like_count,
        comments: item.comments_count,
      },
    }));
  },

  async listComments(
    account: PlatformAccountRecord,
    remotePostId: string,
  ): Promise<PlatformComment[]> {
    const accessToken = decryptToken(account.accessTokenEnc);
    const res = await fetch(
      `${GRAPH_BASE}/${remotePostId}/comments?fields=id,text,username,timestamp&access_token=${encodeURIComponent(accessToken)}`,
    );
    if (!res.ok) return [];
    const json = (await res.json()) as {
      data?: Array<{
        id: string;
        text?: string;
        username?: string;
        timestamp?: string;
      }>;
    };
    return (json.data ?? []).map((item) => ({
      id: item.id,
      platform: "instagram",
      remotePostId,
      authorName: item.username ? `@${item.username}` : "Instagram user",
      text: item.text ?? "",
      publishedAt: item.timestamp ?? new Date().toISOString(),
    }));
  },

  async postComment(
    account: PlatformAccountRecord,
    remotePostId: string,
    text: string,
    parentCommentId?: string,
  ): Promise<PostCommentResult> {
    const accessToken = decryptToken(account.accessTokenEnc);
    const endpoint = parentCommentId
      ? `${GRAPH_BASE}/${parentCommentId}/replies`
      : `${GRAPH_BASE}/${remotePostId}/comments`;

    const res = await fetch(endpoint, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        message: text,
        access_token: accessToken,
      }),
    });
    if (!res.ok) {
      return {
        supported: true,
        errorCode: "API_ERROR",
        errorMessage: await describeApiError("Instagram comment failed", res),
      };
    }
    const json = (await res.json()) as { id?: string };
    return {
      supported: true,
      comment: {
        id: json.id ?? "ig_comment",
        platform: "instagram",
        remotePostId,
        authorName: account.handle,
        text,
        publishedAt: new Date().toISOString(),
      },
    };
  },
  async getVideoStatus(account, remotePostId) {
    const { token, igUserId } = igAuth(account);
    const r = await graphFetch(`${GRAPH_BASE}/${encodeURIComponent(remotePostId)}?fields=id&access_token=${token}`);
    if (r.ok) return "live";
    if (!isNotFound(r)) return "unknown";
    // Code 100 also means "no permission to load it"; only trust it while the account itself is readable.
    const me = await graphFetch(`${GRAPH_BASE}/${encodeURIComponent(igUserId)}?fields=id&access_token=${token}`);
    return me.ok ? "missing" : "unknown";
  },

  async getVideoMetrics(account, remotePostIds) {
    const { token } = igAuth(account);
    const out: Record<string, MetricValues> = {};
    await mapLimit(remotePostIds, META_METRICS_CONCURRENCY, async (id) => {
      const mid = encodeURIComponent(id);
      const [fields, insights] = await Promise.all([
        graphFetch<{ like_count?: number; comments_count?: number }>(
          `${GRAPH_BASE}/${mid}?fields=like_count,comments_count&access_token=${token}`,
        ),
        graphFetch<{ data?: Parameters<typeof sumInsights>[0] }>(
          `${GRAPH_BASE}/${mid}/insights?metric=views,reach,shares,saved&access_token=${token}`,
        ),
      ]);
      out[id] = {
        likes: fields.data?.like_count,
        comments: fields.data?.comments_count,
        ...(insights.ok
          ? pickMetrics(sumInsights(insights.data?.data), { views: "views", reach: "reach", shares: "shares", saves: "saved" })
          : {}),
      };
    });
    return out;
  },

  async getAccountMetrics(account): Promise<AccountMetrics> {
    const { last, prev } = last28Windows();
    const [last28, prev28] = await Promise.all([
      igAccountWindow(account, last.start, last.end),
      igAccountWindow(account, prev.start, prev.end),
    ]);
    // Instagram exposes no lifetime account totals; the metrics service falls back to per-video sums.
    return { lifetime: {}, last28, prev28 };
  },

  async updateVideo(): Promise<ManageResult> {
    return { ok: false, unsupported: true, error: "Captions can only be changed in the Instagram app" };
  },

  async deleteVideo(account, remotePostId): Promise<ManageResult> {
    const { token } = igAuth(account);
    const r = await graphFetch(`${GRAPH_BASE}/${encodeURIComponent(remotePostId)}?access_token=${token}`, {
      method: "DELETE",
    });
    if (r.ok) return { ok: true };
    if (isPermissionError(r)) {
      return { ok: false, unsupported: true, error: "Delete it in the Instagram app (this app lacks Instagram delete access)" };
    }
    return { ok: false, error: graphErrorText("Instagram delete failed", r) };
  },
};
