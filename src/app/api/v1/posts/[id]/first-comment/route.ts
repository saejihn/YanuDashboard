import { NextResponse } from "next/server";
import { z } from "zod";
import { authorizeRequest } from "@/lib/api-guard";
import { retryFirstComment } from "@/lib/services/publish";
import type { Platform } from "@/lib/store/types";

const retrySchema = z.object({
  platform: z.enum(["youtube", "instagram", "facebook", "tiktok"]),
});

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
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

  const parsed = retrySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Valid platform required" }, { status: 400 });
  }

  const { id } = await context.params;
  try {
    const post = await retryFirstComment(id, parsed.data.platform as Platform);
    if (!post) {
      return NextResponse.json({ error: "Post not found" }, { status: 404 });
    }
    return NextResponse.json({ post });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "First comment retry failed" },
      { status: 400 },
    );
  }
}
