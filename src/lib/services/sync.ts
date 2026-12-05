import { getPlatformAdapter, isEffectiveAccountForPlatform } from "@/lib/platforms";
import type { PlatformAdapter } from "@/lib/platforms/types";
import { getStore } from "@/lib/store";
import type { Platform, PlatformAccountRecord, PostWithDetails } from "@/lib/store/types";
import { mapLimit } from "@/lib/concurrency";
import { ensureFreshAccountToken } from "./publish";

/** Platform existence checks in flight at once. */
const STATUS_CHECK_CONCURRENCY = 6;

export interface SyncOptions {
  adapterOverride?: (platform: Platform) => PlatformAdapter | undefined;
}

// shortcut: dashboard posts are scanned from the 100 most recent; add a store query if the library grows past that.
export const RECENT_POST_SCAN = 100;

export function adapterFor(platform: Platform, opts?: SyncOptions): PlatformAdapter {
  return opts?.adapterOverride?.(platform) ?? getPlatformAdapter(platform);
}

export async function connectedAccounts(): Promise<Map<Platform, PlatformAccountRecord>> {
  const accounts = (await getStore().listPlatformAccounts()).filter(
    (a) => isEffectiveAccountForPlatform(a) && a.platform !== "tiktok",
  );
  return new Map(accounts.map((a) => [a.platform, a]));
}

function dashboardRemoteIds(posts: PostWithDetails[]): Set<string> {
  return new Set(
    posts.flatMap((p) =>
      p.targets.filter((t) => t.remotePostId).map((t) => `${t.platform}:${t.remotePostId}`),
    ),
  );
}

/** A post counts as removed once every non-TikTok target is removed. */
export function isPostFullyRemoved(post: Pick<PostWithDetails, "targets">): boolean {
  const real = post.targets.filter((t) => t.platform !== "tiktok");
  return real.length > 0 && real.every((t) => t.status === "removed");
}

/** Marks a video removed everywhere the dashboard knows it: post targets and tracked videos. */
export async function markVideoRemoved(
  platform: Platform,
  remotePostId: string,
  now: Date = new Date(),
): Promise<void> {
  const store = getStore();
  const posts = await store.listPostsWithTargets(RECENT_POST_SCAN);
  for (const post of posts) {
    const hits = post.targets.filter(
      (t) => t.platform === platform && t.remotePostId === remotePostId && t.status !== "removed",
    );
    if (hits.length === 0) continue;
    for (const t of hits) {
      await store.updatePostTarget(t.id, { status: "removed", removedAt: now, checkedAt: now });
    }
    const updated = await store.getPostWithTargets(post.id);
    if (updated && isPostFullyRemoved(updated)) await store.updatePostStatus(post.id, "removed");
  }
  await store.updateTrackedVideo(platform, remotePostId, {
    status: "removed",
    removedAt: now,
    checkedAt: now,
  });
}

/** Stores the connected accounts' recent videos (up to 50 each) that the dashboard did not post. */
export async function discoverExternalVideos(opts?: SyncOptions): Promise<number> {
  const store = getStore();
  const known = dashboardRemoteIds(await store.listPostsWithTargets(RECENT_POST_SCAN));
  let stored = 0;
  await Promise.all([...(await connectedAccounts()).values()].map(async (account) => {
    try {
      const adapter = adapterFor(account.platform, opts);
      const fresh = await ensureFreshAccountToken(account, adapter);
      const recent = (await adapter.listRecentPosts(fresh, 50)).filter(
        (v) => !known.has(`${v.platform}:${v.remotePostId}`),
      );
      await store.upsertTrackedVideos(
        recent.map((v) => ({
          platform: v.platform,
          remotePostId: v.remotePostId,
          title: v.title,
          caption: v.caption,
          remoteUrl: v.remoteUrl,
          thumbnailUrl: v.thumbnailUrl,
          publishedAt: new Date(v.publishedAt),
        })),
      );
      stored += recent.length;
    } catch {
      // one platform failing must not block the others
    }
  }));
  return stored;
}

/**
 * Checks whether published videos still exist. Only an explicit "missing" from the
 * platform marks a video removed; errors and "unknown" just record the check time.
 */
export async function syncRemovedVideos(
  opts: SyncOptions & { maxChecks?: number; minAgeMinutes?: number; now?: Date } = {},
): Promise<{ checked: number; removed: Array<{ platform: Platform; remotePostId: string }> }> {
  const store = getStore();
  const now = opts.now ?? new Date();
  const cutoff = now.getTime() - (opts.minAgeMinutes ?? 10) * 60_000;
  const due = (at: Date | null) => !at || at.getTime() < cutoff;

  const posts = await store.listPostsWithTargets(RECENT_POST_SCAN);
  const candidates = [
    ...posts.flatMap((p) =>
      p.targets
        .filter((t) => t.status === "published" && t.remotePostId && t.platform !== "tiktok" && due(t.checkedAt))
        .map((t) => ({ targetId: t.id as string | null, platform: t.platform, remotePostId: t.remotePostId!, checkedAt: t.checkedAt })),
    ),
    ...(await store.listTrackedVideos())
      .filter((v) => due(v.checkedAt))
      .map((v) => ({ targetId: null, platform: v.platform, remotePostId: v.remotePostId, checkedAt: v.checkedAt })),
  ]
    .sort((a, b) => (a.checkedAt?.getTime() ?? 0) - (b.checkedAt?.getTime() ?? 0))
    .slice(0, opts.maxChecks ?? 40);

  const accounts = await connectedAccounts();
  // Refresh each platform's token once, not once per parallel check.
  const fresh = new Map<Platform, PlatformAccountRecord | null>();
  await Promise.all(
    [...new Set(candidates.map((c) => c.platform))].map(async (platform) => {
      const account = accounts.get(platform);
      if (!account) return fresh.set(platform, null);
      try {
        fresh.set(platform, await ensureFreshAccountToken(account, adapterFor(platform, opts)));
      } catch {
        fresh.set(platform, null);
      }
    }),
  );
  const removed: Array<{ platform: Platform; remotePostId: string }> = [];
  let checked = 0;
  await mapLimit(candidates, STATUS_CHECK_CONCURRENCY, async (c) => {
    const account = fresh.get(c.platform);
    const adapter = adapterFor(c.platform, opts);
    if (!account || !adapter.getVideoStatus) return;
    let status: "live" | "missing" | "unknown" = "unknown";
    try {
      status = await adapter.getVideoStatus(account, c.remotePostId);
    } catch {
      status = "unknown";
    }
    checked++;
    if (status === "missing") {
      await markVideoRemoved(c.platform, c.remotePostId, now);
      removed.push({ platform: c.platform, remotePostId: c.remotePostId });
    } else if (c.targetId) {
      await store.updatePostTarget(c.targetId, { checkedAt: now });
    } else {
      await store.updateTrackedVideo(c.platform, c.remotePostId, { checkedAt: now });
    }
  });
  return { checked, removed };
}
