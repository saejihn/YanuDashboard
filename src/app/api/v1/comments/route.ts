import { NextResponse } from "next/server";
import { z } from "zod";
import { authorizeRequest } from "@/lib/api-guard";
import {
  listCommentsForTarget,
  postCommentForTarget,
} from "@/lib/services/comments";
import type { Platform } from "@/lib/store/types";

const postCommentSchema = z.object({
  postId: z.string().optional(),
  platforms: z
    .array(z.enum(["youtube", "instagram", "facebook", "tiktok"]))
    .optional(),
  platform: z.enum(["youtube", "instagram", "facebook", "tiktok"]).optional(),
  remotePostId: z.string().optional(),
  text: z.string().trim().min(1).max(2000),
  parentCommentId: z.string().optional(),
});

export async function GET(req: Request) {
  const auth = await authorizeRequest(req, "posts:read");
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const url = new URL(req.url);
  const postId = url.searchParams.get("postId") ?? undefined;
  const platform = (url.searchParams.get("platform") as Platform | null) ?? undefined;
  const remotePostId = url.searchParams.get("remotePostId") ?? undefined;

  try {
    const data = await listCommentsForTarget({ postId, platform, remotePostId });
    return NextResponse.json(data);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to load comments" },
      { status: 400 },
    );
  }
}

export async function POST(req: Request) {
  const auth = await authorizeRequest(req, "comments:write");
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = postCommentSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid payload" },
      { status: 400 },
    );
  }

  try {
    const data = await postCommentForTarget({
      postId: parsed.data.postId,
      platforms: parsed.data.platforms as Platform[] | undefined,
      platform: parsed.data.platform as Platform | undefined,
      remotePostId: parsed.data.remotePostId,
      text: parsed.data.text,
      parentCommentId: parsed.data.parentCommentId,
    });
    return NextResponse.json(data);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to post comment" },
      { status: 400 },
    );
  }
}
