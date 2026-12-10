import { and, desc, eq, gte, inArray, isNotNull, isNull, lt, lte, ne, notInArray, or, sql } from "drizzle-orm";
import { getDb } from "@/db";
import {
  apiKeys,
  loginAttempts,
  mediaAssets,
  metricLatest,
  metricSnapshots,
  platformAccounts,
  posts,
  postTargets,
  trackedVideos,
} from "@/db/schema";
import { TERMINAL_TARGET_STATUSES } from "./types";
import { verifyHashTimingSafe } from "@/lib/crypto";
import type { ApiScope } from "@/lib/auth";
import type {
  AccountStatus,
  ApiKeyRecord,
  CreateApiKeyInput,
  CreateMediaAssetInput,
  CreatePostInput,
  CreatePostTargetInput,
  FirstCommentStatus,
  MediaAssetRecord,
  MetricRow,
  MetricSnapshotRow,
  MetricValues,
  Platform,
  PlatformAccountRecord,
  PostSource,
  PostStatus,
  PostTargetRecord,
  PostWithDetails,
  TargetStatus,
  TrackedVideoInput,
  TrackedVideoPatch,
  TrackedVideoRecord,
  UpdatePostTargetPatch,
  UpsertPlatformAccountInput,
  YanuStore,
} from "./types";

function mapAccount(row: typeof platformAccounts.$inferSelect): PlatformAccountRecord {
  return {
    id: row.id,
    platform: row.platform as Platform,
    accountExternalId: row.accountExternalId,
    displayName: row.displayName,
    handle: row.handle,
    avatarUrl: row.avatarUrl,
    accessTokenEnc: row.accessTokenEnc,
    refreshTokenEnc: row.refreshTokenEnc,
    tokenExpiresAt: row.tokenExpiresAt,
    scopes: row.scopesJson ?? [],
    metadata: row.metadataJson ?? {},
    status: row.status as AccountStatus,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mapMedia(row: typeof mediaAssets.$inferSelect): MediaAssetRecord {
  return {
    id: row.id,
    filename: row.filename,
    mimeType: row.mimeType,
    sizeBytes: row.sizeBytes,
    durationSec: row.durationSec,
    width: row.width,
    height: row.height,
    storageKey: row.storageKey,
    publicUrl: row.publicUrl,
    thumbnailUrl: row.thumbnailUrl,
    cleanedUpAt: row.cleanedUpAt,
    createdAt: row.createdAt,
  };
}

function mapTarget(row: typeof postTargets.$inferSelect): PostTargetRecord {
  return {
    id: row.id,
    postId: row.postId,
    platform: row.platform as Platform,
    platformAccountId: row.platformAccountId,
    remotePostId: row.remotePostId,
    remoteUrl: row.remoteUrl,
    status: row.status as TargetStatus,
    errorMessage: row.errorMessage,
    scheduledAt: row.scheduledAt,
    publishedAt: row.publishedAt,
    removedAt: row.removedAt,
    checkedAt: row.checkedAt,
    firstCommentStatus: row.firstCommentStatus as FirstCommentStatus,
    firstCommentId: row.firstCommentId,
    firstCommentError: row.firstCommentError,
    updatedAt: row.updatedAt,
  };
}

function nullsToUndefined(row: Record<string, unknown>): MetricValues {
  const out: MetricValues = {};
  for (const k of ["views", "likes", "comments", "shares", "saves", "reach"] as const) {
    const v = row[k];
    if (typeof v === "number") out[k] = v;
  }
  return out;
}

function metricColumnsOf(r: MetricValues) {
  return {
    views: r.views ?? null,
    likes: r.likes ?? null,
    comments: r.comments ?? null,
    shares: r.shares ?? null,
    saves: r.saves ?? null,
    reach: r.reach ?? null,
  };
}

function mapTracked(row: typeof trackedVideos.$inferSelect): TrackedVideoRecord {
  return {
    id: row.id,
    platform: row.platform as Platform,
    remotePostId: row.remotePostId,
    title: row.title,
    caption: row.caption,
    remoteUrl: row.remoteUrl,
    thumbnailUrl: row.thumbnailUrl,
    publishedAt: row.publishedAt,
    status: row.status as "live" | "removed",
    removedAt: row.removedAt,
    checkedAt: row.checkedAt,
  };
}

function mapApiKey(row: typeof apiKeys.$inferSelect): ApiKeyRecord {
  return {
    id: row.id,
    name: row.name,
    keyPrefix: row.keyPrefix,
    keyHash: row.keyHash,
    scopes: (row.scopesJson ?? []) as ApiScope[],
    lastUsedAt: row.lastUsedAt,
    revokedAt: row.revokedAt,
    createdAt: row.createdAt,
  };
}

export class PostgresStore implements YanuStore {
  async listPlatformAccounts(): Promise<PlatformAccountRecord[]> {
    const db = getDb();
    const rows = await db.select().from(platformAccounts);
    return rows.map(mapAccount);
  }

  async getPlatformAccount(
    platform: Platform,
  ): Promise<PlatformAccountRecord | null> {
    const db = getDb();
    const rows = await db
      .select()
      .from(platformAccounts)
      .where(eq(platformAccounts.platform, platform))
      .limit(1);
    return rows[0] ? mapAccount(rows[0]) : null;
  }

  async upsertPlatformAccount(
    input: UpsertPlatformAccountInput,
  ): Promise<PlatformAccountRecord> {
    const db = getDb();
    const now = new Date();
    const existing = await db
      .select()
      .from(platformAccounts)
      .where(
        and(
          eq(platformAccounts.platform, input.platform),
          eq(platformAccounts.accountExternalId, input.accountExternalId),
        ),
      )
      .limit(1);

    if (existing[0]) {
      const [updated] = await db
        .update(platformAccounts)
        .set({
          displayName: input.displayName,
          handle: input.handle,
          avatarUrl: input.avatarUrl,
          accessTokenEnc: input.accessTokenEnc,
          refreshTokenEnc: input.refreshTokenEnc,
          tokenExpiresAt: input.tokenExpiresAt,
          scopesJson: input.scopes,
          metadataJson: input.metadata,
          status: input.status,
          updatedAt: now,
        })
        .where(eq(platformAccounts.id, existing[0].id))
        .returning();
      return mapAccount(updated);
    }

    const [created] = await db
      .insert(platformAccounts)
      .values({
        platform: input.platform,
        accountExternalId: input.accountExternalId,
        displayName: input.displayName,
        handle: input.handle,
        avatarUrl: input.avatarUrl,
        accessTokenEnc: input.accessTokenEnc,
        refreshTokenEnc: input.refreshTokenEnc,
        tokenExpiresAt: input.tokenExpiresAt,
        scopesJson: input.scopes,
        metadataJson: input.metadata,
        status: input.status,
        createdAt: now,
        updatedAt: now,
      })
      .returning();
    return mapAccount(created);
  }

  async deletePlatformAccount(platform: Platform): Promise<void> {
    const db = getDb();
    await db
      .delete(platformAccounts)
      .where(eq(platformAccounts.platform, platform));
  }

  async createMediaAsset(
    input: CreateMediaAssetInput,
  ): Promise<MediaAssetRecord> {
    const db = getDb();
    const [created] = await db
      .insert(mediaAssets)
      .values({
        filename: input.filename,
        mimeType: input.mimeType,
        sizeBytes: input.sizeBytes,
        durationSec: input.durationSec,
        width: input.width,
        height: input.height,
        storageKey: input.storageKey,
        publicUrl: input.publicUrl,
        thumbnailUrl: input.thumbnailUrl,
      })
      .returning();
    return mapMedia(created);
  }

  async getMediaAsset(id: string): Promise<MediaAssetRecord | null> {
    const db = getDb();
    const rows = await db
      .select()
      .from(mediaAssets)
      .where(eq(mediaAssets.id, id))
      .limit(1);
    return rows[0] ? mapMedia(rows[0]) : null;
  }

  async markMediaAssetCleanedUp(id: string): Promise<void> {
    const db = getDb();
    await db
      .update(mediaAssets)
      .set({ cleanedUpAt: new Date() })
      .where(eq(mediaAssets.id, id));
  }

  async isMediaAssetInUse(mediaAssetId: string, exceptPostId: string): Promise<boolean> {
    const db = getDb();
    const rows = await db
      .select({ id: postTargets.id })
      .from(postTargets)
      .innerJoin(posts, eq(posts.id, postTargets.postId))
      .where(
        and(
          eq(posts.mediaAssetId, mediaAssetId),
          ne(posts.id, exceptPostId),
          notInArray(postTargets.status, [...TERMINAL_TARGET_STATUSES]),
        ),
      )
      .limit(1);
    return rows.length > 0;
  }

  async createPostWithTargets(
    postInput: CreatePostInput,
    targetInputs: CreatePostTargetInput[],
  ): Promise<PostWithDetails> {
    const db = getDb();
    const [post] = await db
      .insert(posts)
      .values({
        mediaAssetId: postInput.mediaAssetId,
        title: postInput.title,
        description: postInput.description,
        hashtagsJson: postInput.hashtags,
        platformOverridesJson: postInput.platformOverrides,
        source: postInput.source,
        status: postInput.status,
        firstComment: postInput.firstComment ?? "",
      })
      .returning();

    const targets =
      targetInputs.length > 0
        ? await db
            .insert(postTargets)
            .values(
              targetInputs.map((t) => ({
                postId: post.id,
                platform: t.platform,
                platformAccountId: t.platformAccountId,
                remotePostId: t.remotePostId,
                remoteUrl: t.remoteUrl,
                status: t.status,
                errorMessage: t.errorMessage,
                scheduledAt: t.scheduledAt ?? null,
                firstCommentStatus: t.firstCommentStatus ?? "none",
              })),
            )
            .returning()
        : [];

    const media = await this.getMediaAsset(post.mediaAssetId);
    return {
      id: post.id,
      mediaAssetId: post.mediaAssetId,
      title: post.title,
      description: post.description,
      hashtags: post.hashtagsJson ?? [],
      platformOverrides: post.platformOverridesJson ?? {},
      source: post.source as PostSource,
      status: post.status as PostStatus,
      firstComment: post.firstComment,
      createdAt: post.createdAt,
      updatedAt: post.updatedAt,
      media,
      targets: targets.map(mapTarget),
    };
  }

  async getPostWithTargets(id: string): Promise<PostWithDetails | null> {
    const db = getDb();
    const rows = await db.select().from(posts).where(eq(posts.id, id)).limit(1);
    if (!rows[0]) return null;
    const post = rows[0];
    const [media, targets] = await Promise.all([
      this.getMediaAsset(post.mediaAssetId),
      db.select().from(postTargets).where(eq(postTargets.postId, post.id)),
    ]);
    return {
      id: post.id,
      mediaAssetId: post.mediaAssetId,
      title: post.title,
      description: post.description,
      hashtags: post.hashtagsJson ?? [],
      platformOverrides: post.platformOverridesJson ?? {},
      source: post.source as PostSource,
      status: post.status as PostStatus,
      firstComment: post.firstComment,
      createdAt: post.createdAt,
      updatedAt: post.updatedAt,
      media,
      targets: targets.map(mapTarget),
    };
  }

  async listPostsWithTargets(limit = 30): Promise<PostWithDetails[]> {
    const db = getDb();
    const postRows = await db
      .select()
      .from(posts)
      .orderBy(desc(posts.createdAt))
      .limit(limit);
    if (postRows.length === 0) return [];

    const postIds = postRows.map((p) => p.id);
    const mediaIds = Array.from(new Set(postRows.map((p) => p.mediaAssetId)));

    const [targetRows, mediaRows] = await Promise.all([
      db.select().from(postTargets).where(inArray(postTargets.postId, postIds)),
      db.select().from(mediaAssets).where(inArray(mediaAssets.id, mediaIds)),
    ]);

    const mediaById = new Map(mediaRows.map((m) => [m.id, mapMedia(m)]));
    const targetsByPost = new Map<string, PostTargetRecord[]>();
    for (const t of targetRows) {
      const list = targetsByPost.get(t.postId) ?? [];
      list.push(mapTarget(t));
      targetsByPost.set(t.postId, list);
    }

    return postRows.map((post) => ({
      id: post.id,
      mediaAssetId: post.mediaAssetId,
      title: post.title,
      description: post.description,
      hashtags: post.hashtagsJson ?? [],
      platformOverrides: post.platformOverridesJson ?? {},
      source: post.source as PostSource,
      status: post.status as PostStatus,
      firstComment: post.firstComment,
      createdAt: post.createdAt,
      updatedAt: post.updatedAt,
      media: mediaById.get(post.mediaAssetId) ?? null,
      targets: targetsByPost.get(post.id) ?? [],
    }));
  }

  async updatePostStatus(id: string, status: PostStatus): Promise<void> {
    const db = getDb();
    await db
      .update(posts)
      .set({ status, updatedAt: new Date() })
      .where(eq(posts.id, id));
  }

  async deleteScheduledPost(id: string): Promise<"deleted" | "not_found" | "started"> {
    const db = getDb();
    // Targets cascade with the post.
    const rows = await db
      .delete(posts)
      .where(
        and(
          eq(posts.id, id),
          sql`not exists (select 1 from ${postTargets} where ${postTargets.postId} = ${posts.id} and ${postTargets.status} <> 'scheduled')`,
        ),
      )
      .returning({ id: posts.id });
    if (rows.length > 0) return "deleted";
    const exists = await db.select({ id: posts.id }).from(posts).where(eq(posts.id, id)).limit(1);
    return exists.length > 0 ? "started" : "not_found";
  }

  async updatePostTarget(
    targetId: string,
    patch: UpdatePostTargetPatch,
  ): Promise<PostTargetRecord | null> {
    const db = getDb();
    const [updated] = await db
      .update(postTargets)
      .set({
        ...(patch.status !== undefined ? { status: patch.status } : {}),
        ...(patch.remotePostId !== undefined
          ? { remotePostId: patch.remotePostId }
          : {}),
        ...(patch.remoteUrl !== undefined ? { remoteUrl: patch.remoteUrl } : {}),
        ...(patch.errorMessage !== undefined
          ? { errorMessage: patch.errorMessage }
          : {}),
        ...(patch.scheduledAt !== undefined
          ? { scheduledAt: patch.scheduledAt }
          : {}),
        ...(patch.publishedAt !== undefined
          ? { publishedAt: patch.publishedAt }
          : {}),
        ...(patch.removedAt !== undefined ? { removedAt: patch.removedAt } : {}),
        ...(patch.checkedAt !== undefined ? { checkedAt: patch.checkedAt } : {}),
        ...(patch.firstCommentStatus !== undefined
          ? { firstCommentStatus: patch.firstCommentStatus }
          : {}),
        ...(patch.firstCommentId !== undefined
          ? { firstCommentId: patch.firstCommentId }
          : {}),
        ...(patch.firstCommentError !== undefined
          ? { firstCommentError: patch.firstCommentError }
          : {}),
        updatedAt: new Date(),
      })
      .where(eq(postTargets.id, targetId))
      .returning();
    return updated ? mapTarget(updated) : null;
  }

  async listDueScheduledTargets(now = new Date()): Promise<PostTargetRecord[]> {
    const db = getDb();
    const rows = await db
      .select()
      .from(postTargets)
      .where(
        and(
          eq(postTargets.status, "scheduled"),
          isNotNull(postTargets.scheduledAt),
          lte(postTargets.scheduledAt, now),
        ),
      );
    return rows.map(mapTarget);
  }

  async claimFirstComment(targetId: string, opts?: { staleBefore?: Date }): Promise<boolean> {
    const claimable = inArray(postTargets.firstCommentStatus, ["pending", "failed"]);
    const rows = await getDb()
      .update(postTargets)
      .set({ firstCommentStatus: "posting", updatedAt: new Date() })
      .where(
        and(
          eq(postTargets.id, targetId),
          opts?.staleBefore
            ? or(claimable, and(eq(postTargets.firstCommentStatus, "posting"), lt(postTargets.updatedAt, opts.staleBefore)))
            : claimable,
        ),
      )
      .returning({ id: postTargets.id });
    return rows.length === 1;
  }

  async updatePost(id: string, patch: { title?: string; description?: string }): Promise<void> {
    await getDb()
      .update(posts)
      .set({
        ...(patch.title !== undefined ? { title: patch.title } : {}),
        ...(patch.description !== undefined ? { description: patch.description } : {}),
        updatedAt: new Date(),
      })
      .where(eq(posts.id, id));
  }

  async upsertTrackedVideos(videos: TrackedVideoInput[]): Promise<void> {
    if (videos.length === 0) return;
    await getDb()
      .insert(trackedVideos)
      .values(videos)
      .onConflictDoUpdate({
        target: [trackedVideos.platform, trackedVideos.remotePostId],
        // status/removedAt deliberately untouched: a removed video is never resurrected here.
        set: {
          title: sql`excluded.title`,
          caption: sql`excluded.caption`,
          remoteUrl: sql`excluded.remote_url`,
          thumbnailUrl: sql`excluded.thumbnail_url`,
          publishedAt: sql`excluded.published_at`,
        },
      });
  }

  async listTrackedVideos(
    opts: { platform?: Platform; includeRemoved?: boolean } = {},
  ): Promise<TrackedVideoRecord[]> {
    const rows = await getDb()
      .select()
      .from(trackedVideos)
      .where(
        and(
          opts.platform ? eq(trackedVideos.platform, opts.platform) : undefined,
          opts.includeRemoved ? undefined : eq(trackedVideos.status, "live"),
        ),
      )
      .orderBy(desc(trackedVideos.publishedAt));
    const perPlatform = new Map<string, number>();
    return rows
      .filter((r) => {
        const n = (perPlatform.get(r.platform) ?? 0) + 1;
        perPlatform.set(r.platform, n);
        return n <= 50;
      })
      .map(mapTracked);
  }

  async updateTrackedVideo(
    platform: Platform,
    remotePostId: string,
    patch: TrackedVideoPatch,
  ): Promise<void> {
    await getDb()
      .update(trackedVideos)
      .set({
        ...(patch.status !== undefined ? { status: patch.status } : {}),
        ...(patch.removedAt !== undefined ? { removedAt: patch.removedAt } : {}),
        ...(patch.checkedAt !== undefined ? { checkedAt: patch.checkedAt } : {}),
      })
      .where(and(eq(trackedVideos.platform, platform), eq(trackedVideos.remotePostId, remotePostId)));
  }

  async clearRemoved(): Promise<{ posts: number; trackedVideos: number }> {
    const db = getDb();
    // Posts with at least one non-tiktok target and none of them still live.
    const deleted = await db
      .delete(posts)
      .where(
        and(
          sql`exists (select 1 from post_targets t where t.post_id = ${posts.id} and t.platform <> 'tiktok')`,
          sql`not exists (select 1 from post_targets t where t.post_id = ${posts.id} and t.platform <> 'tiktok' and t.status <> 'removed')`,
        ),
      )
      .returning({ id: posts.id });
    const tracked = await db
      .delete(trackedVideos)
      .where(eq(trackedVideos.status, "removed"))
      .returning({ id: trackedVideos.id });
    return { posts: deleted.length, trackedVideos: tracked.length };
  }

  async upsertLatestMetrics(rows: MetricRow[]): Promise<void> {
    if (rows.length === 0) return;
    await getDb()
      .insert(metricLatest)
      .values(rows.map((r) => ({ platform: r.platform, subject: r.subject, fetchedAt: r.fetchedAt, ...metricColumnsOf(r) })))
      .onConflictDoUpdate({
        target: [metricLatest.platform, metricLatest.subject],
        set: {
          views: sql`excluded.views`,
          likes: sql`excluded.likes`,
          comments: sql`excluded.comments`,
          shares: sql`excluded.shares`,
          saves: sql`excluded.saves`,
          reach: sql`excluded.reach`,
          fetchedAt: sql`excluded.fetched_at`,
        },
      });
  }

  async listLatestMetrics(): Promise<MetricRow[]> {
    const rows = await getDb().select().from(metricLatest);
    return rows.map((r) => ({
      platform: r.platform as Platform,
      subject: r.subject,
      fetchedAt: r.fetchedAt,
      ...nullsToUndefined(r),
    }));
  }

  async upsertMetricSnapshots(rows: MetricSnapshotRow[]): Promise<void> {
    if (rows.length === 0) return;
    await getDb()
      .insert(metricSnapshots)
      .values(rows.map((r) => ({ platform: r.platform, subject: r.subject, day: r.day, ...metricColumnsOf(r) })))
      .onConflictDoUpdate({
        target: [metricSnapshots.platform, metricSnapshots.subject, metricSnapshots.day],
        set: {
          views: sql`excluded.views`,
          likes: sql`excluded.likes`,
          comments: sql`excluded.comments`,
          shares: sql`excluded.shares`,
          saves: sql`excluded.saves`,
          reach: sql`excluded.reach`,
        },
      });
  }

  async listMetricSnapshots(sinceDay: string): Promise<MetricSnapshotRow[]> {
    const rows = await getDb()
      .select()
      .from(metricSnapshots)
      .where(gte(metricSnapshots.day, sinceDay))
      .orderBy(metricSnapshots.day);
    return rows.map((r) => ({
      platform: r.platform as Platform,
      subject: r.subject,
      day: r.day,
      ...nullsToUndefined(r),
    }));
  }

  async pruneMetricSnapshots(beforeDay: string): Promise<number> {
    const rows = await getDb()
      .delete(metricSnapshots)
      .where(lt(metricSnapshots.day, beforeDay))
      .returning({ day: metricSnapshots.day });
    return rows.length;
  }

  async createApiKey(input: CreateApiKeyInput): Promise<ApiKeyRecord> {
    const db = getDb();
    const [created] = await db
      .insert(apiKeys)
      .values({
        name: input.name,
        keyPrefix: input.keyPrefix,
        keyHash: input.keyHash,
        scopesJson: input.scopes,
      })
      .returning();
    return mapApiKey(created);
  }

  async listApiKeys(): Promise<ApiKeyRecord[]> {
    const db = getDb();
    const rows = await db
      .select()
      .from(apiKeys)
      .orderBy(desc(apiKeys.createdAt));
    return rows.map(mapApiKey);
  }

  async findActiveApiKeyByRaw(raw: string): Promise<ApiKeyRecord | null> {
    const db = getDb();
    const prefix = raw.slice(0, 12);
    const rows = await db
      .select()
      .from(apiKeys)
      .where(and(eq(apiKeys.keyPrefix, prefix), isNull(apiKeys.revokedAt)));
    for (const row of rows) {
      if (verifyHashTimingSafe(raw, row.keyHash)) {
        return mapApiKey(row);
      }
    }
    return null;
  }

  async touchApiKey(id: string): Promise<void> {
    const db = getDb();
    await db
      .update(apiKeys)
      .set({ lastUsedAt: new Date() })
      .where(eq(apiKeys.id, id));
  }

  async countLoginAttempt(key: string, windowMs: number): Promise<number> {
    const db = getDb();
    const now = new Date();
    const windowFloor = new Date(now.getTime() - windowMs);
    const [row] = await db
      .insert(loginAttempts)
      .values({ key, failures: 1, windowStart: now })
      .onConflictDoUpdate({
        target: loginAttempts.key,
        set: {
          failures: sql`case when ${loginAttempts.windowStart} < ${windowFloor} then 1 else ${loginAttempts.failures} + 1 end`,
          windowStart: sql`case when ${loginAttempts.windowStart} < ${windowFloor} then ${now} else ${loginAttempts.windowStart} end`,
        },
      })
      .returning({ failures: loginAttempts.failures });
    return row?.failures ?? 1;
  }

  async clearLoginAttempts(key: string): Promise<void> {
    const db = getDb();
    await db.delete(loginAttempts).where(eq(loginAttempts.key, key));
  }

  async revokeApiKey(id: string): Promise<void> {
    const db = getDb();
    await db
      .update(apiKeys)
      .set({ revokedAt: new Date() })
      .where(eq(apiKeys.id, id));
  }
}
