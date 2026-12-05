import {
  getPlatformAdapter,
  isEffectiveAccountForPlatform,
} from "@/lib/platforms";
import type {
  PlatformComment,
  PostCommentResult,
  RemotePost,
} from "@/lib/platforms/types";
import { getStore } from "@/lib/store";
import type { Platform, PostWithDetails } from "@/lib/store/types";
import { ensureFreshAccountToken } from "./publish";
import { discoverExternalVideos } from "./sync";

export type TrackedRemotePost = RemotePost & {
  status: "live" | "removed";
  removedAt: string | null;
};

// shortcut: per-instance memory, so a cold serverless start rediscovers once; the cron also discovers.
let lastDiscoveryAt = 0;
const DISCOVERY_INTERVAL_MS = 15 * 60_000;

export async function listUnifiedPosts(includeRemote = true): Promise<{
  posts: PostWithDetails[];
  remotePosts: TrackedRemotePost[];
}> {
  const store = getStore();
  const posts = await store.listPostsWithTargets(30);
  if (!includeRemote) {
    return { posts, remotePosts: [] };
  }

  if (Date.now() - lastDiscoveryAt > DISCOVERY_INTERVAL_MS) {
    lastDiscoveryAt = Date.now();
    await discoverExternalVideos();
  }

  const knownRemoteIds = new Set(
    posts.flatMap((p) =>
      p.targets
        .filter((t) => t.remotePostId)
        .map((t) => `${t.platform}:${t.remotePostId}`),
    ),
  );
  const tracked = await store.listTrackedVideos({ includeRemoved: true });
  const remotePosts = tracked
    .filter((v) => !knownRemoteIds.has(`${v.platform}:${v.remotePostId}`))
    .map((v) => ({
      platform: v.platform,
      remotePostId: v.remotePostId,
      title: v.title,
      caption: v.caption,
      remoteUrl: v.remoteUrl,
      thumbnailUrl: v.thumbnailUrl,
      publishedAt: v.publishedAt.toISOString(),
      status: v.status,
      removedAt: v.removedAt?.toISOString() ?? null,
    }));

  return { posts, remotePosts };
}

export async function listCommentsForTarget(query: {
  postId?: string;
  platform?: Platform;
  remotePostId?: string;
}): Promise<{
  comments: PlatformComment[];
  notes: Partial<Record<Platform, string>>;
}> {
  const store = getStore();
  const accounts = (await store.listPlatformAccounts()).filter(
    isEffectiveAccountForPlatform,
  );
  const accountByPlatform = new Map(accounts.map((a) => [a.platform, a]));
  const notes: Partial<Record<Platform, string>> = {};

  const targetsToQuery: Array<{ platform: Platform; remotePostId: string }> = [];

  if (query.postId) {
    const post = await store.getPostWithTargets(query.postId);
    if (!post) throw new Error(`Post ${query.postId} not found`);
    for (const t of post.targets) {
      if (query.platform && t.platform !== query.platform) continue;
      if (t.remotePostId) {
        targetsToQuery.push({
          platform: t.platform,
          remotePostId: t.remotePostId,
        });
      }
    }
  } else if (query.platform && query.remotePostId) {
    targetsToQuery.push({
      platform: query.platform,
      remotePostId: query.remotePostId,
    });
  } else {
    throw new Error("Provide either postId or both platform and remotePostId");
  }

  const all = await Promise.all(
    targetsToQuery.map(async ({ platform, remotePostId }) => {
      const account = accountByPlatform.get(platform);
      if (!account) return [] as PlatformComment[];
      const adapter = getPlatformAdapter(platform);
      if (!adapter.capabilities.supportsCommenting && adapter.capabilities.commentNote) {
        notes[platform] = adapter.capabilities.commentNote;
      }
      try {
        const fresh = await ensureFreshAccountToken(account, adapter);
        return await adapter.listComments(fresh, remotePostId);
      } catch {
        return [] as PlatformComment[];
      }
    }),
  );

  const comments = all
    .flat()
    .sort(
      (a, b) =>
        new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime(),
    );

  return { comments, notes };
}

export interface CommentPlatformOutcome extends PostCommentResult {
  platform: Platform;
  remotePostId: string;
}

export async function postCommentForTarget(input: {
  postId?: string;
  platforms?: Platform[];
  platform?: Platform;
  remotePostId?: string;
  text: string;
  parentCommentId?: string;
}): Promise<{ results: CommentPlatformOutcome[] }> {
  const text = input.text.trim();
  if (!text) {
    throw new Error("Comment text cannot be empty");
  }

  const store = getStore();
  const accounts = (await store.listPlatformAccounts()).filter(
    isEffectiveAccountForPlatform,
  );
  const accountByPlatform = new Map(accounts.map((a) => [a.platform, a]));

  const destinations: Array<{ platform: Platform; remotePostId: string; removed?: boolean }> = [];

  if (input.postId) {
    const post = await store.getPostWithTargets(input.postId);
    if (!post) throw new Error(`Post ${input.postId} not found`);
    for (const target of post.targets) {
      if (
        input.platforms &&
        input.platforms.length > 0 &&
        !input.platforms.includes(target.platform)
      ) {
        continue;
      }
      if (target.remotePostId) {
        destinations.push({
          platform: target.platform,
          remotePostId: target.remotePostId,
          removed: target.status === "removed",
        });
      }
    }
  } else if (input.platform && input.remotePostId) {
    destinations.push({
      platform: input.platform,
      remotePostId: input.remotePostId,
    });
  } else {
    throw new Error("Provide either postId or both platform and remotePostId");
  }

  const results = await Promise.all(
    destinations.map(async ({ platform, remotePostId, removed }) => {
      if (removed) {
        return {
          platform,
          remotePostId,
          supported: true,
          errorCode: "API_ERROR" as const,
          errorMessage: `This video was removed on ${platform}`,
        };
      }
      const account = accountByPlatform.get(platform);
      if (!account) {
        return {
          platform,
          remotePostId,
          supported: true,
          errorCode: "API_ERROR" as const,
          errorMessage: `No ${platform} account connected`,
        };
      }
      const adapter = getPlatformAdapter(platform);
      const fresh = await ensureFreshAccountToken(account, adapter);
      const outcome = await adapter.postComment(
        fresh,
        remotePostId,
        text,
        input.parentCommentId,
      );
      return {
        platform,
        remotePostId,
        ...outcome,
      };
    }),
  );

  return { results };
}
