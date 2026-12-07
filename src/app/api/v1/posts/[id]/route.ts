import { NextResponse } from "next/server";
import { authorizeRequest } from "@/lib/api-guard";
import { deleteScheduledPost, pollAndAdvancePostStatus } from "@/lib/services/publish";

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  const auth = await authorizeRequest(req, "posts:read");
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const { id } = await context.params;
  const post = await pollAndAdvancePostStatus(id);
  if (!post) {
    return NextResponse.json({ error: "Post not found" }, { status: 404 });
  }
  return NextResponse.json({ post });
}

/** Deletes a scheduled post that no platform has started publishing yet. */
export async function DELETE(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  const auth = await authorizeRequest(req, "posts:write");
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const { id } = await context.params;
  try {
    await deleteScheduledPost(id);
    return NextResponse.json({ ok: true });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Could not delete the post";
    return NextResponse.json({ error: message }, { status: /not found/i.test(message) ? 404 : 409 });
  }
}
