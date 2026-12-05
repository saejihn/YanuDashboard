import { NextResponse, after } from "next/server";
import { z } from "zod";
import { authorizeRequest } from "@/lib/api-guard";
import { listUnifiedPosts } from "@/lib/services/comments";
import { syncRemovedVideos } from "@/lib/services/sync";
import { runOnce } from "@/lib/concurrency";
import {
  advanceProcessingPosts,
  createAndStartPublish,
  executePostTargets,
  FIRST_COMMENT_MAX,
  processDueScheduledTargets,
} from "@/lib/services/publish";
import type { Platform } from "@/lib/store/types";

const createPostSchema = z.object({
  mediaAssetId: z.string().optional(),
  videoUrl: z.string().optional(),
  filename: z.string().optional(),
  title: z.string().optional(),
  description: z.string().default(""),
  hashtags: z.array(z.string()).default([]),
  platforms: z
    .array(z.enum(["youtube", "instagram", "facebook", "tiktok"]))
    .optional(),
  overrides: z.record(z.string(), z.record(z.string(), z.unknown())).optional(),
  scheduledAt: z.string().nullable().optional(),
  scheduledByPlatform: z
    .record(
      z.enum(["youtube", "instagram", "facebook", "tiktok"]),
      z.string().nullable(),
    )
    .optional(),
  publish: z.boolean().default(true),
  firstComment: z.string().max(FIRST_COMMENT_MAX).optional(),
});

export async function GET(req: Request) {
  const auth = await authorizeRequest(req, "posts:read");
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }
  await processDueScheduledTargets();
  await advanceProcessingPosts();
  const url = new URL(req.url);
  const includeRemote = url.searchParams.get("include_remote") !== "false";
  // Platform calls (deleted-video checks, discovery) run after the response, not before it.
  const data = await listUnifiedPosts(includeRemote, (job) => after(() => job().then(() => undefined)));
  after(() => runOnce("sync-removed", () => syncRemovedVideos({ maxChecks: 20 })).then(() => undefined));
  return NextResponse.json(data);
}

export async function POST(req: Request) {
  const auth = await authorizeRequest(req, "posts:write");
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = createPostSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid payload" },
      { status: 400 },
    );
  }

  try {
    const created = await createAndStartPublish({
      mediaAssetId: parsed.data.mediaAssetId,
      videoUrl: parsed.data.videoUrl,
      filename: parsed.data.filename,
      title: parsed.data.title,
      description: parsed.data.description,
      hashtags: parsed.data.hashtags,
      platforms: parsed.data.platforms as Platform[] | undefined,
      overrides: parsed.data.overrides,
      scheduledAt: parsed.data.scheduledAt ?? null,
      scheduledByPlatform: parsed.data.scheduledByPlatform as
        | Partial<Record<Platform, string | null>>
        | undefined,
      source: auth.actor === "owner" ? "web" : "api",
      firstComment: parsed.data.firstComment,
      publish: parsed.data.publish,
    });

    const hasPendingTargets = created.targets.some(
      (t) => t.status === "pending",
    );

    if (parsed.data.publish && hasPendingTargets) {
      // On Next.js / Vercel, schedule background target execution via after() when available;
      // in non-Next test runtimes, execute immediately so callers receive real state.
      try {
        after(async () => {
          await executePostTargets(created.id);
        });
      } catch {
        const executed = await executePostTargets(created.id);
        return NextResponse.json({ post: executed ?? created }, { status: 201 });
      }
    }

    return NextResponse.json({ post: created }, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to create post" },
      { status: 400 },
    );
  }
}
