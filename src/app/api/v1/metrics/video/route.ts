import { NextResponse } from "next/server";
import { z } from "zod";
import { authorizeRequest } from "@/lib/api-guard";
import { getVideoMetricsHistory } from "@/lib/services/metrics";

const querySchema = z.object({
  platform: z.enum(["youtube", "instagram", "facebook"]),
  remotePostId: z.string().min(1),
});

export async function GET(req: Request) {
  const auth = await authorizeRequest(req, "posts:read");
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const params = new URL(req.url).searchParams;
  const parsed = querySchema.safeParse({
    platform: params.get("platform"),
    remotePostId: params.get("remotePostId"),
  });
  if (!parsed.success) return NextResponse.json({ error: "platform and remotePostId required" }, { status: 400 });

  return NextResponse.json(await getVideoMetricsHistory(parsed.data.platform, parsed.data.remotePostId));
}
