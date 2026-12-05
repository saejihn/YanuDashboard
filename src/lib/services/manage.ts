import type { ManageResult, VideoEditPatch } from "@/lib/platforms/types";
import { getStore } from "@/lib/store";
import type { Platform, PostTargetRecord, PostWithDetails } from "@/lib/store/types";
import { ensureFreshAccountToken } from "./publish";
import {
  adapterFor,
  connectedAccounts,
  markVideoRemoved,
  RECENT_POST_SCAN,
  type SyncOptions,
} from "./sync";

const PLATFORM_NAMES: Record<Platform, string> = {
  youtube: "YouTube",
  facebook: "Facebook",
  instagram: "Instagram",
  tiktok: "TikTok",
};

type VideoRef = { platform: Platform; remotePostId: string };

/** Finds the dashboard post/target or tracked video behind a remote video. */
async function locate(ref: VideoRef): Promise<{
  post?: PostWithDetails;
  target?: PostTargetRecord;
  /** A dashboard target or tracked video; anything else is refused (a Page token could delete any Page object). */
  known: boolean;
  removed: boolean;
}> {
  const store = getStore();
  for (const post of await store.listPostsWithTargets(RECENT_POST_SCAN)) {
    const target = post.targets.find(
      (t) => t.platform === ref.platform && t.remotePostId === ref.remotePostId,
    );
    if (target) return { post, target, known: true, removed: target.status === "removed" };
  }
  const tracked = (await store.listTrackedVideos({ platform: ref.platform, includeRemoved: true })).find(
    (v) => v.remotePostId === ref.remotePostId,
  );
  return { known: Boolean(tracked), removed: tracked?.status === "removed" };
}

const unknownError = (platform: Platform): ManageResult => ({
  ok: false,
  notFound: true,
  error: `This isn't a ${PLATFORM_NAMES[platform]} video the dashboard tracks`,
});

const removedError = (platform: Platform): ManageResult => ({
  ok: false,
  error: `This video was removed on ${PLATFORM_NAMES[platform]}`,
});

async function withAccount(
  ref: VideoRef,
  opts: SyncOptions | undefined,
  run: (
    adapter: ReturnType<typeof adapterFor>,
    account: Awaited<ReturnType<typeof ensureFreshAccountToken>>,
  ) => Promise<ManageResult>,
): Promise<ManageResult> {
  const account = (await connectedAccounts()).get(ref.platform);
  if (!account) return { ok: false, error: `No ${PLATFORM_NAMES[ref.platform]} account connected` };
  const adapter = adapterFor(ref.platform, opts);
  try {
    return await run(adapter, await ensureFreshAccountToken(account, adapter));
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Platform request failed" };
  }
}

export async function editVideo(
  input: VideoRef & { patch: VideoEditPatch },
  opts?: SyncOptions,
): Promise<ManageResult> {
  const found = await locate(input);
  if (!found.known) return unknownError(input.platform);
  if (found.removed) return removedError(input.platform);
  const result = await withAccount(input, opts, async (adapter, account) =>
    adapter.updateVideo
      ? adapter.updateVideo(account, input.remotePostId, input.patch)
      : { ok: false, unsupported: true, error: `Editing is not supported on ${PLATFORM_NAMES[input.platform]}` },
  );
  // Keep the dashboard's copy in step with what the platform now shows.
  if (result.ok && found.post && (input.patch.title !== undefined || input.patch.description !== undefined)) {
    await getStore().updatePost(found.post.id, {
      title: input.patch.title,
      description: input.patch.description,
    });
  }
  return result;
}

export async function deleteVideos(
  input: { targets: VideoRef[] },
  opts?: SyncOptions,
): Promise<Array<VideoRef & ManageResult>> {
  const results: Array<VideoRef & ManageResult> = [];
  for (const ref of input.targets) {
    const found = await locate(ref);
    const result: ManageResult = !found.known
      ? unknownError(ref.platform)
      : found.removed
        ? removedError(ref.platform)
        : await withAccount(ref, opts, async (adapter, account) =>
          adapter.deleteVideo
            ? adapter.deleteVideo(account, ref.remotePostId)
            : { ok: false, unsupported: true, error: `Deleting is not supported on ${PLATFORM_NAMES[ref.platform]}` },
        );
    if (result.ok) await markVideoRemoved(ref.platform, ref.remotePostId);
    results.push({ ...ref, ...result });
  }
  return results;
}
