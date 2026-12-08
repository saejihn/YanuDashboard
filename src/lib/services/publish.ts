import { decryptToken, encryptToken } from "@/lib/crypto";
import { deleteStagedMedia, validatePublicVideoUrl } from "@/lib/media/s3";
import {
  getPlatformAdapter,
  isEffectiveAccountForPlatform,
} from "@/lib/platforms";
import {
  formatPostForPlatform,
  type PlatformOverride,
} from "@/lib/platforms/formatter";
import type { PlatformAdapter } from "@/lib/platforms/types";
import { getStore } from "@/lib/store";
import { TERMINAL_TARGET_STATUSES } from "@/lib/store/types";
import {
  PRIMARY_PLATFORMS,
  type Platform,
  type PlatformAccountRecord,
  type PostSource,
  type PostStatus,
  type PostTargetRecord,
  type PostWithDetails,
} from "@/lib/store/types";

export interface CreatePublishInput {
  mediaAssetId?: string;
  videoUrl?: string;
  filename?: string;
  title?: string;
  description: string;
  hashtags: string[];
  platforms?: Platform[];
  overrides?: Partial<Record<Platform, PlatformOverride>>;
  scheduledAt?: string | null;
  scheduledByPlatform?: Partial<Record<Platform, string | null>>;
  source?: PostSource;
  publish?: boolean;
  /** Posted on every platform once that platform's video is live. Max 2200 chars. */
  firstComment?: string;
}

export const FIRST_COMMENT_MAX = 2200;

export interface ExecutionOptions {
  adapterOverride?: (platform: Platform) => PlatformAdapter | undefined;
  onCleanupMedia?: (storageKey: string) => Promise<void>;
}

const TERMINAL_STATUS_SET = new Set(TERMINAL_TARGET_STATUSES);

function computeAggregatePostStatus(allTargets: PostTargetRecord[]): PostStatus {
  if (allTargets.length === 0) return "draft";
  // Removed videos are history, not outcomes: judge the post by what is left.
  const targets = allTargets.filter((t) => t.status !== "removed");
  if (targets.length === 0) return "removed";
  const hasInFlight = targets.some(
    (t) =>
      t.status === "pending" ||
      t.status === "uploading" ||
      t.status === "processing",
  );
  if (hasInFlight) return "publishing";

  const hasScheduled = targets.some((t) => t.status === "scheduled");
  if (hasScheduled) return "scheduled";

  const succeeded = targets.filter(
    (t) => t.status === "published" || t.status === "inbox_draft",
  ).length;
  const failed = targets.filter((t) => t.status === "failed").length;

  if (succeeded > 0 && failed > 0) return "partial_failure";
  if (failed === targets.length) return "failed";
  return "published";
}

function resolveTargetSchedule(
  platform: Platform,
  input: CreatePublishInput,
  now: Date,
): Date | null {
  const hasPerPlatform =
    input.scheduledByPlatform != null &&
    Object.prototype.hasOwnProperty.call(input.scheduledByPlatform, platform);
  const raw = hasPerPlatform
    ? input.scheduledByPlatform![platform]
    : input.scheduledAt;

  if (!raw) return null;
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) {
    throw new Error(`Invalid scheduledAt timestamp for ${platform}`);
  }
  return parsed.getTime() > now.getTime() ? parsed : null;
}

export async function ensureFreshAccountToken(
  account: PlatformAccountRecord,
  adapter: PlatformAdapter,
): Promise<PlatformAccountRecord> {
  const needsRefresh =
    account.tokenExpiresAt &&
    account.tokenExpiresAt.getTime() < Date.now() + 5 * 60 * 1000 &&
    account.refreshTokenEnc &&
    adapter.refreshToken;

  if (!needsRefresh) return account;

  try {
    const refreshToken = decryptToken(account.refreshTokenEnc!);
    const refreshed = await adapter.refreshToken!(refreshToken);
    const store = getStore();
    return await store.upsertPlatformAccount({
      platform: account.platform,
      accountExternalId: account.accountExternalId,
      displayName: account.displayName,
      handle: account.handle,
      avatarUrl: account.avatarUrl,
      accessTokenEnc: encryptToken(refreshed.accessToken),
      refreshTokenEnc: refreshed.refreshToken
        ? encryptToken(refreshed.refreshToken)
        : account.refreshTokenEnc,
      tokenExpiresAt: refreshed.expiresInSec
        ? new Date(Date.now() + refreshed.expiresInSec * 1000)
        : account.tokenExpiresAt,
      scopes: account.scopes,
      metadata: account.metadata,
      status: "connected",
    });
  } catch {
    return account;
  }
}

async function maybeCleanupStagedMedia(
  post: PostWithDetails,
  onCleanupMedia?: (storageKey: string) => Promise<void>,
): Promise<void> {
  if (!post.media?.storageKey || post.media.cleanedUpAt) return;
  const allTerminal =
    post.targets.length > 0 &&
    post.targets.every((t) => TERMINAL_STATUS_SET.has(t.status));
  if (!allTerminal) return;
  if (await getStore().isMediaAssetInUse(post.media.id, post.id)) return;

  const cleanup = onCleanupMedia ?? deleteStagedMedia;
  try {
    await cleanup(post.media.storageKey);
    await getStore().markMediaAssetCleanedUp(post.media.id);
  } catch {
    // Cleanup is best-effort and must not fail the publish status response.
  }
}

/** Cancels a scheduled post before any platform has started publishing it, and frees its staged video. */
export async function deleteScheduledPost(
  postId: string,
  opts?: { onCleanupMedia?: (storageKey: string) => Promise<void> },
): Promise<void> {
  const store = getStore();
  const post = await store.getPostWithTargets(postId);
  const outcome = await store.deleteScheduledPost(postId);
  if (outcome === "not_found") throw new Error("Post not found");
  if (outcome === "started") throw new Error("This post has already started publishing and can't be deleted here");
  if (post?.media?.storageKey && !post.media.cleanedUpAt) {
    try {
      if (await store.isMediaAssetInUse(post.media.id, post.id)) return;
      await (opts?.onCleanupMedia ?? deleteStagedMedia)(post.media.storageKey);
      await store.markMediaAssetCleanedUp(post.media.id);
    } catch {
      // Best-effort: the post is already gone; a leftover staged file only costs storage.
    }
  }
}

export async function createAndStartPublish(
  input: CreatePublishInput,
): Promise<PostWithDetails> {
  const store = getStore();

  let mediaAssetId = input.mediaAssetId;
  if (mediaAssetId) {
    const media = await store.getMediaAsset(mediaAssetId);
    if (!media) throw new Error("Media asset not found");
    if (media.cleanedUpAt) {
      throw new Error("This video was already cleared from storage. Upload the video again.");
    }
  }
  if (!mediaAssetId) {
    if (!input.videoUrl) {
      throw new Error("Either mediaAssetId or videoUrl is required");
    }
    const validUrl = validatePublicVideoUrl(input.videoUrl);
    const createdMedia = await store.createMediaAsset({
      filename: input.filename || "reel.mp4",
      mimeType: "video/mp4",
      sizeBytes: 0,
      durationSec: null,
      width: 1080,
      height: 1920,
      storageKey: null,
      publicUrl: validUrl,
      thumbnailUrl: null,
    });
    mediaAssetId = createdMedia.id;
  }

  const accounts = (await store.listPlatformAccounts()).filter(
    isEffectiveAccountForPlatform,
  );
  const accountByPlatform = new Map(accounts.map((a) => [a.platform, a]));

  const requestedPlatforms: Platform[] =
    input.platforms && input.platforms.length > 0
      ? input.platforms
      : PRIMARY_PLATFORMS.filter((p) => accountByPlatform.has(p));

  const isPublish = input.publish !== false;
  const now = new Date();
  const firstComment = input.firstComment?.trim() ?? "";
  if (firstComment.length > FIRST_COMMENT_MAX) {
    throw new Error(`First comment must be at most ${FIRST_COMMENT_MAX} characters`);
  }
  const firstCommentStatusFor = (platform: Platform) =>
    firstComment && platform !== "tiktok" ? ("pending" as const) : ("none" as const);

  const targetInputs = requestedPlatforms.map((platform) => {
    const account = accountByPlatform.get(platform) ?? null;
    const scheduledAt = isPublish
      ? resolveTargetSchedule(platform, input, now)
      : null;

    if (!account && isPublish) {
      return {
        platform,
        platformAccountId: null,
        status: "failed" as const,
        remotePostId: null,
        remoteUrl: null,
        errorMessage: `No ${platform} account connected`,
        scheduledAt: null,
        firstCommentStatus: firstCommentStatusFor(platform),
      };
    }
    return {
      platform,
      platformAccountId: account?.id ?? null,
      status: scheduledAt ? ("scheduled" as const) : ("pending" as const),
      remotePostId: null,
      remoteUrl: null,
      errorMessage: null,
      scheduledAt,
      firstCommentStatus: firstCommentStatusFor(platform),
    };
  });

  const hasPending = targetInputs.some((t) => t.status === "pending");
  const hasScheduled = targetInputs.some((t) => t.status === "scheduled");
  const initialPostStatus: PostStatus = !isPublish
    ? "draft"
    : hasPending
      ? "publishing"
      : hasScheduled
        ? "scheduled"
        : "failed";

  return store.createPostWithTargets(
    {
      mediaAssetId,
      title: input.title ?? "",
      description: input.description,
      hashtags: input.hashtags,
      platformOverrides: (input.overrides ?? {}) as Record<
        string,
        Record<string, unknown>
      >,
      source: input.source ?? "web",
      status: initialPostStatus,
      firstComment,
    },
    targetInputs,
  );
}

export async function executePostTargets(
  postId: string,
  opts?: ExecutionOptions,
): Promise<PostWithDetails | null> {
  const store = getStore();
  const post = await store.getPostWithTargets(postId);
  if (!post || !post.media) return post;

  const accounts = (await store.listPlatformAccounts()).filter(
    isEffectiveAccountForPlatform,
  );
  const accountByPlatform = new Map(accounts.map((a) => [a.platform, a]));

  const pendingTargets = post.targets.filter((t) => t.status === "pending");

  await Promise.all(
    pendingTargets.map(async (target) => {
      const account = accountByPlatform.get(target.platform);
      if (!account) {
        await store.updatePostTarget(target.id, {
          status: "failed",
          errorMessage: `No ${target.platform} account connected`,
        });
        return;
      }

      const blockedIds = Array.isArray(account.metadata?.blockedAccountIds)
        ? (account.metadata.blockedAccountIds as string[])
        : [];
      if (blockedIds.includes(account.accountExternalId)) {
        await store.updatePostTarget(target.id, {
          status: "failed",
          errorMessage: `Publishing blocked: ${account.displayName} (${account.handle}) is marked "Never post" in Connections.`,
        });
        return;
      }

      await store.updatePostTarget(target.id, { status: "uploading" });
      const adapter =
        opts?.adapterOverride?.(target.platform) ??
        getPlatformAdapter(target.platform);

      try {
        const freshAccount = await ensureFreshAccountToken(account, adapter);
        const formatted = formatPostForPlatform(target.platform, {
          title: post.title,
          description: post.description,
          hashtags: post.hashtags,
          overrides: post.platformOverrides as Partial<
            Record<Platform, PlatformOverride>
          >,
        });

        const result = await adapter.publishReel(
          freshAccount,
          post.media!,
          formatted,
        );

        await store.updatePostTarget(target.id, {
          status: result.status,
          remotePostId: result.remotePostId,
          remoteUrl: result.remoteUrl,
          errorMessage: result.errorMessage ?? null,
          publishedAt:
            result.status === "published" || result.status === "inbox_draft"
              ? new Date()
              : null,
        });
      } catch (err) {
        await store.updatePostTarget(target.id, {
          status: "failed",
          errorMessage:
            err instanceof Error ? err.message : "Unexpected publish error",
        });
      }
    }),
  );

  const updated = await store.getPostWithTargets(postId);
  if (!updated) return null;

  const nextStatus = computeAggregatePostStatus(updated.targets);
  await store.updatePostStatus(postId, nextStatus);
  const finalPost = await store.getPostWithTargets(postId);
  if (finalPost) {
    await maybeCleanupStagedMedia(finalPost, opts?.onCleanupMedia);
  }
  await postPendingFirstComments(postId, opts);
  return store.getPostWithTargets(postId);
}

export async function pollAndAdvancePostStatus(
  postId: string,
  opts?: ExecutionOptions,
): Promise<PostWithDetails | null> {
  const store = getStore();
  let post = await store.getPostWithTargets(postId);
  if (!post) return null;

  const nowMs = Date.now();
  const dueScheduled = post.targets.filter(
    (t) =>
      t.status === "scheduled" &&
      t.scheduledAt != null &&
      t.scheduledAt.getTime() <= nowMs,
  );
  if (dueScheduled.length > 0) {
    for (const target of dueScheduled) {
      await store.updatePostTarget(target.id, { status: "pending" });
    }
    await store.updatePostStatus(postId, "publishing");
    post = (await executePostTargets(postId, opts)) ?? post;
  }

  const processingTargets = post.targets.filter(
    (t) => t.status === "processing" && t.remotePostId,
  );
  if (processingTargets.length === 0) {
    await maybeCleanupStagedMedia(post, opts?.onCleanupMedia);
    await postPendingFirstComments(postId, opts);
    return store.getPostWithTargets(postId);
  }

  const accounts = (await store.listPlatformAccounts()).filter(
    isEffectiveAccountForPlatform,
  );
  const accountByPlatform = new Map(accounts.map((a) => [a.platform, a]));

  await Promise.all(
    processingTargets.map(async (target) => {
      const account = accountByPlatform.get(target.platform);
      if (!account || !target.remotePostId) return;
      const adapter =
        opts?.adapterOverride?.(target.platform) ??
        getPlatformAdapter(target.platform);
      if (!adapter.checkPublishStatus) return;

      try {
        const freshAccount = await ensureFreshAccountToken(account, adapter);
        const checked = await adapter.checkPublishStatus(
          freshAccount,
          target.remotePostId,
        );
        await store.updatePostTarget(target.id, {
          status: checked.status,
          remotePostId: checked.remotePostId ?? target.remotePostId,
          remoteUrl: checked.remoteUrl ?? target.remoteUrl,
          errorMessage: checked.errorMessage ?? null,
          publishedAt:
            checked.status === "published" ? new Date() : target.publishedAt,
        });
      } catch (err) {
        await store.updatePostTarget(target.id, {
          status: "failed",
          errorMessage:
            err instanceof Error ? err.message : "Status poll failed",
        });
      }
    }),
  );

  const refreshed = await store.getPostWithTargets(postId);
  if (!refreshed) return null;

  const nextStatus = computeAggregatePostStatus(refreshed.targets);
  if (nextStatus !== refreshed.status) {
    await store.updatePostStatus(postId, nextStatus);
  }

  const settled = await store.getPostWithTargets(postId);
  if (settled) {
    await maybeCleanupStagedMedia(settled, opts?.onCleanupMedia);
  }
  await postPendingFirstComments(postId, opts);
  return store.getPostWithTargets(postId);
}

export async function processDueScheduledTargets(
  opts?: ExecutionOptions & { now?: Date },
): Promise<{ processedPostIds: string[]; processedTargetCount: number }> {
  const store = getStore();
  const dueTargets = await store.listDueScheduledTargets(opts?.now ?? new Date());
  if (dueTargets.length === 0) {
    return { processedPostIds: [], processedTargetCount: 0 };
  }

  const postIds = Array.from(new Set(dueTargets.map((t) => t.postId)));
  for (const target of dueTargets) {
    await store.updatePostTarget(target.id, { status: "pending" });
  }
  for (const postId of postIds) {
    await store.updatePostStatus(postId, "publishing");
    await executePostTargets(postId, opts);
  }

  return {
    processedPostIds: postIds,
    processedTargetCount: dueTargets.length,
  };
}

// Instagram containers only publish when polled; the cron polls so posts finish even if nobody watches them.
// shortcut: only scans the 50 most recent posts, upgrade to a store query if backlogs ever exceed that.
export async function advanceProcessingPosts(
  opts?: ExecutionOptions,
): Promise<string[]> {
  const recent = await getStore().listPostsWithTargets(50);
  const inFlight = recent.filter((p) =>
    p.targets.some((t) => t.status === "processing"),
  );
  for (const post of inFlight) {
    await pollAndAdvancePostStatus(post.id, opts);
  }
  return inFlight.map((p) => p.id);
}

export async function retryPostTarget(
  postId: string,
  platform: Platform,
  opts?: ExecutionOptions,
): Promise<PostWithDetails | null> {
  const store = getStore();
  const post = await store.getPostWithTargets(postId);
  if (!post) return null;
  const target = post.targets.find((t) => t.platform === platform);
  if (!target) {
    throw new Error(`Platform ${platform} is not a target on post ${postId}`);
  }
  if (target.status === "removed") {
    throw new Error(`This video was removed on ${platform}; it cannot be republished from here`);
  }
  await store.updatePostTarget(target.id, {
    status: "pending",
    errorMessage: null,
    scheduledAt: null,
  });
  await store.updatePostStatus(postId, "publishing");
  return executePostTargets(postId, opts);
}

/**
 * Posts the post's first comment on every published target still waiting for it.
 * Exactly-once: each target is claimed atomically before posting, so the cron and
 * UI polling can both call this without double-posting.
 */
export async function postPendingFirstComments(
  postId: string,
  opts?: ExecutionOptions,
): Promise<void> {
  const store = getStore();
  const post = await store.getPostWithTargets(postId);
  if (!post?.firstComment) return;
  const ready = post.targets.filter(
    (t) => t.firstCommentStatus === "pending" && t.status === "published" && t.remotePostId,
  );
  if (ready.length === 0) return;

  const accounts = (await store.listPlatformAccounts()).filter(isEffectiveAccountForPlatform);
  const accountByPlatform = new Map(accounts.map((a) => [a.platform, a]));

  for (const target of ready) {
    if (!(await store.claimFirstComment(target.id))) continue;
    await postClaimedFirstComment(target, post.firstComment, accountByPlatform, opts);
  }
}

/** Posts a first comment this caller has already claimed, recording posted or failed. */
async function postClaimedFirstComment(
  target: PostTargetRecord,
  text: string,
  accountByPlatform: Map<Platform, PlatformAccountRecord>,
  opts?: ExecutionOptions,
): Promise<void> {
  const store = getStore();
  try {
    const account = accountByPlatform.get(target.platform);
    if (!account) throw new Error(`No ${target.platform} account connected`);
    const adapter = opts?.adapterOverride?.(target.platform) ?? getPlatformAdapter(target.platform);
    const fresh = await ensureFreshAccountToken(account, adapter);
    const result = await adapter.postComment(fresh, target.remotePostId!, text);
    if (!result.comment) {
      throw new Error(result.errorMessage ?? "The platform did not accept the comment");
    }
    await store.updatePostTarget(target.id, {
      firstCommentStatus: "posted",
      firstCommentId: result.comment.id,
      firstCommentError: null,
    });
  } catch (err) {
    await store.updatePostTarget(target.id, {
      firstCommentStatus: "failed",
      firstCommentError: err instanceof Error ? err.message : "First comment failed",
    });
  }
}

/** A comment left in "posting" this long was interrupted (timeout or crash) and may be retried. */
const FIRST_COMMENT_STALE_MS = 5 * 60_000;

export async function retryFirstComment(
  postId: string,
  platform: Platform,
  opts?: ExecutionOptions,
): Promise<PostWithDetails | null> {
  const store = getStore();
  const post = await store.getPostWithTargets(postId);
  if (!post) return null;
  const target = post.targets.find((t) => t.platform === platform);
  if (!target) throw new Error(`Platform ${platform} is not a target on post ${postId}`);
  if (target.status === "removed") throw new Error(`This video was removed on ${platform}`);
  const staleBefore = new Date(Date.now() - FIRST_COMMENT_STALE_MS);
  const stuck = target.firstCommentStatus === "posting" && target.updatedAt < staleBefore;
  if (target.firstCommentStatus !== "failed" && !stuck) {
    throw new Error(`No failed first comment to retry on ${platform}`);
  }
  if (!post.firstComment || !target.remotePostId) {
    throw new Error(`Nothing to comment on ${platform} yet`);
  }
  // Claim atomically: a second retry arriving at the same time loses here instead of posting twice.
  if (!(await store.claimFirstComment(target.id, { staleBefore }))) {
    return store.getPostWithTargets(postId);
  }
  const accounts = (await store.listPlatformAccounts()).filter(isEffectiveAccountForPlatform);
  await postClaimedFirstComment(target, post.firstComment, new Map(accounts.map((a) => [a.platform, a])), opts);
  return store.getPostWithTargets(postId);
}
