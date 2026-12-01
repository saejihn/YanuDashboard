import { NextResponse } from "next/server";
import { authorizeRequest } from "@/lib/api-guard";
import { pollAndAdvancePostStatus } from "@/lib/services/publish";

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
