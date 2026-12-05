import { randomUUID } from "node:crypto";
import type {
  MediaAssetRecord,
  MetricValues,
  Platform,
  PlatformAccountRecord,
} from "@/lib/store/types";
import type { FormattedPlatformPost } from "./formatter";
import type {
  ManageResult,
  OAuthExchangeResult,
  PlatformAdapter,
  PlatformCapabilities,
  PlatformComment,
  PostCommentResult,
  PublishResult,
  RemotePost,
} from "./types";

const demoCommentsStore = new Map<string, PlatformComment[]>();
const demoContainers = new Map<string, { checks: number }>();
const demoDeleted = new Set<string>();

/** Deterministic fake numbers so demo metrics are stable between refreshes. */
function demoMetrics(remotePostId: string): MetricValues {
  const seed = [...remotePostId].reduce((acc, ch) => acc + ch.charCodeAt(0), 0);
  const views = 500 + seed * 13;
  return { views, likes: Math.round(views / 12), comments: Math.round(views / 90) };
}

const EDIT_CAPS: Record<Platform, [boolean, boolean, boolean]> = {
  youtube: [true, true, true],
  facebook: [false, true, true],
  instagram: [false, false, true],
  tiktok: [false, false, false],
};

const DEMO_CAPABILITIES: Record<
  Platform,
  Omit<PlatformCapabilities, "canEditTitle" | "canEditDescription" | "canDelete">
> = {
  youtube: {
    platform: "youtube",
    label: "YouTube Shorts",
    tier: "primary",
    supportsDirectPublish: true,
    supportsCommenting: true,
    publishModeNote: "Demo mode: simulated Shorts publish",
  },
  instagram: {
    platform: "instagram",
    label: "Instagram Reels",
    tier: "primary",
    supportsDirectPublish: true,
    supportsCommenting: true,
    publishModeNote: "Demo mode: simulated 2-step container publish",
  },
  facebook: {
    platform: "facebook",
    label: "Facebook Reels",
    tier: "primary",
    supportsDirectPublish: true,
    supportsCommenting: true,
    publishModeNote: "Demo mode: simulated Facebook Page Reels publish",
  },
  tiktok: {
    platform: "tiktok",
    label: "TikTok",
    tier: "optional",
    supportsDirectPublish: false,
    supportsCommenting: false,
    publishModeNote: "Demo mode: simulated TikTok Inbox draft delivery",
    commentNote:
      "TikTok's public v2 API does not support third-party comment posting.",
  },
};

function commentKey(platform: Platform, remotePostId: string): string {
  return `${platform}:${remotePostId}`;
}

export function createDemoAdapter(platform: Platform): PlatformAdapter {
  return {
    platform,
    capabilities: {
      ...DEMO_CAPABILITIES[platform],
      canEditTitle: EDIT_CAPS[platform][0],
      canEditDescription: EDIT_CAPS[platform][1],
      canDelete: EDIT_CAPS[platform][2],
    },

    isConfigured(): boolean {
      return true;
    },

    getAuthUrl(state: string): string {
      return `/api/oauth/${platform}/callback?code=demo_code&state=${encodeURIComponent(state)}`;
    },

    async exchangeCode(): Promise<OAuthExchangeResult> {
      return {
        accountExternalId: `demo_${platform}_owner`,
        displayName: "Yanu Studio",
        handle: platform === "facebook" ? "YanuStudioPage" : "@yanustudio",
        avatarUrl: null,
        accessToken: `demo-access-${platform}`,
        refreshToken: `demo-refresh-${platform}`,
        expiresInSec: 60 * 60 * 24 * 30,
        scopes: ["demo"],
        metadata: {
          mode: "demo",
          ...(platform === "tiktok" ? { publishMode: "inbox_draft" } : {}),
        },
      };
    },

    async publishReel(
      _account: PlatformAccountRecord,
      _media: MediaAssetRecord,
      _formatted: FormattedPlatformPost,
    ): Promise<PublishResult> {
      void _account;
      void _media;
      void _formatted;
      const suffix = randomUUID().slice(0, 8);
      if (platform === "instagram") {
        const containerId = `ig_demo_container_${suffix}`;
        demoContainers.set(containerId, { checks: 0 });
        return {
          status: "processing",
          remotePostId: containerId,
          remoteUrl: null,
        };
      }
      if (platform === "tiktok") {
        return {
          status: "inbox_draft",
          remotePostId: `tt_demo_inbox_${suffix}`,
          remoteUrl: "https://www.tiktok.com/creator-center/upload",
        };
      }
      if (platform === "youtube") {
        const id = `yt_demo_${suffix}`;
        return {
          status: "published",
          remotePostId: id,
          remoteUrl: `https://youtube.com/shorts/${id}`,
        };
      }
      const id = `fb_demo_${suffix}`;
      return {
        status: "published",
        remotePostId: id,
        remoteUrl: `https://www.facebook.com/reel/${id}`,
      };
    },

    async checkPublishStatus(
      _account: PlatformAccountRecord,
      remoteContainerId: string,
    ): Promise<PublishResult> {
      void _account;
      const entry = demoContainers.get(remoteContainerId) ?? { checks: 0 };
      entry.checks += 1;
      demoContainers.set(remoteContainerId, entry);
      const mediaId = remoteContainerId.replace("container", "reel");
      return {
        status: "published",
        remotePostId: mediaId,
        remoteUrl: `https://www.instagram.com/reel/${mediaId}/`,
      };
    },

    async listRecentPosts(): Promise<RemotePost[]> {
      if (platform === "youtube") {
        return [
          {
            platform: "youtube",
            remotePostId: "yt_demo_ext_901",
            title: "Desk audio chain in 30 seconds #Shorts",
            caption: "Dynamic mic + low-cut filter for small rooms #audio #Shorts",
            remoteUrl: "https://youtube.com/shorts/yt_demo_ext_901",
            thumbnailUrl: null,
            publishedAt: new Date(Date.now() - 1000 * 60 * 60 * 18).toISOString(),
            metrics: { views: 4820, likes: 312, comments: 14 },
          },
        ];
      }
      if (platform === "instagram") {
        return [
          {
            platform: "instagram",
            remotePostId: "ig_demo_ext_902",
            title: "Color grading dark studio footage",
            caption: "Keeping skin tones clean under warm key light #colorgrading #reels",
            remoteUrl: "https://www.instagram.com/reel/ig_demo_ext_902/",
            thumbnailUrl: null,
            publishedAt: new Date(Date.now() - 1000 * 60 * 60 * 24).toISOString(),
            metrics: { likes: 640, comments: 22 },
          },
        ];
      }
      if (platform === "facebook") {
        return [
          {
            platform: "facebook",
            remotePostId: "fb_demo_ext_903",
            title: "Behind the scenes framing 9:16",
            caption: "Safe zones matter more than people think #reels #video",
            remoteUrl: "https://www.facebook.com/reel/fb_demo_ext_903",
            thumbnailUrl: null,
            publishedAt: new Date(Date.now() - 1000 * 60 * 60 * 36).toISOString(),
          },
        ];
      }
      return [];
    },

    async listComments(
      _account: PlatformAccountRecord,
      remotePostId: string,
    ): Promise<PlatformComment[]> {
      void _account;
      if (platform === "tiktok") return [];
      const key = commentKey(platform, remotePostId);
      const existing = demoCommentsStore.get(key);
      if (existing) return existing;
      const seeded: PlatformComment[] = [
        {
          id: `c_seed_${platform}_1`,
          platform,
          remotePostId,
          authorName: platform === "instagram" ? "@mika.frames" : "Mika Frames",
          text: "What diffusion softbox size are you using here?",
          publishedAt: new Date(Date.now() - 1000 * 60 * 42).toISOString(),
        },
      ];
      demoCommentsStore.set(key, seeded);
      return seeded;
    },

    async postComment(
      account: PlatformAccountRecord,
      remotePostId: string,
      text: string,
    ): Promise<PostCommentResult> {
      if (platform === "tiktok") {
        return {
          supported: false,
          errorCode: "UNSUPPORTED_BY_PLATFORM",
          errorMessage:
            "TikTok's public v2 API does not support posting comments from third-party apps. Open the video in TikTok to comment.",
          externalUrl: `https://www.tiktok.com/${account.handle}/video/${remotePostId}`,
        };
      }
      const key = commentKey(platform, remotePostId);
      const existing = demoCommentsStore.get(key) ?? [];
      const created: PlatformComment = {
        id: `c_demo_${randomUUID().slice(0, 8)}`,
        platform,
        remotePostId,
        authorName: account.handle,
        text,
        publishedAt: new Date().toISOString(),
      };
      demoCommentsStore.set(key, [...existing, created]);
      return { supported: true, comment: created };
    },
    ...(platform === "tiktok"
      ? {}
      : {
          async getVideoStatus(_account: PlatformAccountRecord, remotePostId: string) {
            return demoDeleted.has(commentKey(platform, remotePostId)) ? "missing" : "live";
          },
          async getVideoMetrics(_account: PlatformAccountRecord, remotePostIds: string[]) {
            return Object.fromEntries(remotePostIds.map((id) => [id, demoMetrics(id)]));
          },
          async getAccountMetrics() {
            return {
              lifetime: { views: 48_200, likes: 3_904, comments: 412 },
              last28: { views: 12_400, likes: 980, comments: 96 },
              prev28: { views: 10_100, likes: 870, comments: 88 },
            };
          },
          async updateVideo(): Promise<ManageResult> {
            // Mirror the real platforms: Instagram captions cannot be edited via the API.
            if (platform === "instagram") {
              return { ok: false, unsupported: true, error: "Captions can only be changed in the Instagram app" };
            }
            return { ok: true };
          },
          async deleteVideo(_account: PlatformAccountRecord, remotePostId: string): Promise<ManageResult> {
            demoDeleted.add(commentKey(platform, remotePostId));
            return { ok: true };
          },
        }),
  };
}
