import { and, desc, eq, inArray, isNotNull, isNull, lte } from "drizzle-orm";
import { getDb } from "@/db";
import {
  apiKeys,
  mediaAssets,
  platformAccounts,
  posts,
  postTargets,
} from "@/db/schema";
import { verifyHashTimingSafe } from "@/lib/crypto";
import type { ApiScope } from "@/lib/auth";
import type {
  AccountStatus,
  ApiKeyRecord,
  CreateApiKeyInput,
  CreateMediaAssetInput,
  CreatePostInput,
  CreatePostTargetInput,
  MediaAssetRecord,
  Platform,
  PlatformAccountRecord,
  PostSource,
  PostStatus,
  PostTargetRecord,
  PostWithDetails,
  TargetStatus,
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
    updatedAt: row.updatedAt,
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

  async revokeApiKey(id: string): Promise<void> {
    const db = getDb();
    await db
      .update(apiKeys)
      .set({ revokedAt: new Date() })
      .where(eq(apiKeys.id, id));
  }
}
