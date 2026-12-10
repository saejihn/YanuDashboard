import {
  bigint,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

export const platformAccounts = pgTable(
  "platform_accounts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    platform: text("platform").notNull(),
    accountExternalId: text("account_external_id").notNull(),
    displayName: text("display_name").notNull(),
    handle: text("handle").notNull(),
    avatarUrl: text("avatar_url"),
    accessTokenEnc: text("access_token_enc").notNull(),
    refreshTokenEnc: text("refresh_token_enc"),
    tokenExpiresAt: timestamp("token_expires_at", { withTimezone: true }),
    scopesJson: jsonb("scopes_json").$type<string[]>().notNull().default([]),
    metadataJson: jsonb("metadata_json")
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    status: text("status").notNull().default("connected"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("platform_accounts_platform_external_idx").on(
      table.platform,
      table.accountExternalId,
    ),
  ],
);

export const mediaAssets = pgTable("media_assets", {
  id: uuid("id").defaultRandom().primaryKey(),
  filename: text("filename").notNull(),
  mimeType: text("mime_type").notNull(),
  sizeBytes: bigint("size_bytes", { mode: "number" }).notNull().default(0),
  durationSec: integer("duration_sec"),
  width: integer("width"),
  height: integer("height"),
  storageKey: text("storage_key"),
  publicUrl: text("public_url").notNull(),
  thumbnailUrl: text("thumbnail_url"),
  cleanedUpAt: timestamp("cleaned_up_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const posts = pgTable("posts", {
  id: uuid("id").defaultRandom().primaryKey(),
  mediaAssetId: uuid("media_asset_id")
    .notNull()
    .references(() => mediaAssets.id),
  title: text("title").notNull().default(""),
  description: text("description").notNull().default(""),
  hashtagsJson: jsonb("hashtags_json").$type<string[]>().notNull().default([]),
  platformOverridesJson: jsonb("platform_overrides_json")
    .$type<Record<string, Record<string, unknown>>>()
    .notNull()
    .default({}),
  source: text("source").notNull().default("web"),
  status: text("status").notNull().default("draft"),
  firstComment: text("first_comment").notNull().default(""),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const postTargets = pgTable("post_targets", {
  id: uuid("id").defaultRandom().primaryKey(),
  postId: uuid("post_id")
    .notNull()
    .references(() => posts.id, { onDelete: "cascade" }),
  platform: text("platform").notNull(),
  platformAccountId: uuid("platform_account_id").references(
    () => platformAccounts.id,
    { onDelete: "set null" },
  ),
  remotePostId: text("remote_post_id"),
  remoteUrl: text("remote_url"),
  status: text("status").notNull().default("pending"),
  errorMessage: text("error_message"),
  scheduledAt: timestamp("scheduled_at", { withTimezone: true }),
  publishedAt: timestamp("published_at", { withTimezone: true }),
  removedAt: timestamp("removed_at", { withTimezone: true }),
  checkedAt: timestamp("checked_at", { withTimezone: true }),
  firstCommentStatus: text("first_comment_status").notNull().default("none"),
  firstCommentId: text("first_comment_id"),
  firstCommentError: text("first_comment_error"),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const apiKeys = pgTable("api_keys", {
  id: uuid("id").defaultRandom().primaryKey(),
  name: text("name").notNull(),
  keyPrefix: text("key_prefix").notNull(),
  keyHash: text("key_hash").notNull(),
  scopesJson: jsonb("scopes_json").$type<string[]>().notNull().default([]),
  lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const trackedVideos = pgTable(
  "tracked_videos",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    platform: text("platform").notNull(),
    remotePostId: text("remote_post_id").notNull(),
    title: text("title").notNull().default(""),
    caption: text("caption").notNull().default(""),
    remoteUrl: text("remote_url").notNull().default(""),
    thumbnailUrl: text("thumbnail_url"),
    publishedAt: timestamp("published_at", { withTimezone: true }).notNull(),
    status: text("status").notNull().default("live"),
    removedAt: timestamp("removed_at", { withTimezone: true }),
    checkedAt: timestamp("checked_at", { withTimezone: true }),
  },
  (t) => [uniqueIndex("tracked_videos_platform_remote_idx").on(t.platform, t.remotePostId)],
);

const metricColumns = {
  views: bigint("views", { mode: "number" }),
  likes: bigint("likes", { mode: "number" }),
  comments: bigint("comments", { mode: "number" }),
  shares: bigint("shares", { mode: "number" }),
  saves: bigint("saves", { mode: "number" }),
  reach: bigint("reach", { mode: "number" }),
};

export const metricLatest = pgTable(
  "metric_latest",
  {
    platform: text("platform").notNull(),
    subject: text("subject").notNull(),
    ...metricColumns,
    fetchedAt: timestamp("fetched_at", { withTimezone: true }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.platform, t.subject] })],
);

export const metricSnapshots = pgTable(
  "metric_snapshots",
  {
    platform: text("platform").notNull(),
    subject: text("subject").notNull(),
    day: text("day").notNull(),
    ...metricColumns,
  },
  (t) => [primaryKey({ columns: [t.platform, t.subject, t.day] })],
);

/** Failed owner logins per client IP, for the login lockout. */
export const loginAttempts = pgTable("login_attempts", {
  key: text("key").primaryKey(),
  failures: integer("failures").notNull().default(0),
  windowStart: timestamp("window_start", { withTimezone: true }).notNull(),
});
