import { NextResponse } from "next/server";
import { z } from "zod";
import { authorizeRequest } from "@/lib/api-guard";
import { deleteVideos, editVideo } from "@/lib/services/manage";
import type { ManageResult } from "@/lib/platforms/types";

const platformSchema = z.enum(["youtube", "instagram", "facebook"]);

const patchSchema = z
  .object({
    title: z.string().min(1).max(100).optional(),
    description: z.string().max(5000).optional(),
    tags: z.array(z.string().max(100)).max(50).optional(),
    privacy: z.enum(["public", "unlisted", "private"]).optional(),
  })
  .refine((p) => Object.values(p).some((v) => v !== undefined), {
    message: "Nothing to change",
  });

const statusFor = (r: ManageResult) => (r.ok ? 200 : r.notFound ? 404 : r.unsupported ? 422 : 502);

type Context = { params: Promise<{ platform: string; remoteId: string }> };

async function parseTarget(context: Context) {
  const { platform, remoteId } = await context.params;
  const parsed = platformSchema.safeParse(platform);
  return parsed.success ? { platform: parsed.data, remotePostId: decodeURIComponent(remoteId) } : null;
}

export async function PATCH(req: Request, context: Context) {
  const auth = await authorizeRequest(req, "posts:write");
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const target = await parseTarget(context);
  if (!target) return NextResponse.json({ error: "Unsupported platform" }, { status: 400 });

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const patch = patchSchema.safeParse(body);
  if (!patch.success) {
    return NextResponse.json({ error: patch.error.issues[0]?.message ?? "Invalid payload" }, { status: 400 });
  }

  const result = await editVideo({ ...target, patch: patch.data });
  return NextResponse.json(result, { status: statusFor(result) });
}

export async function DELETE(req: Request, context: Context) {
  const auth = await authorizeRequest(req, "posts:write");
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const target = await parseTarget(context);
  if (!target) return NextResponse.json({ error: "Unsupported platform" }, { status: 400 });

  const [result] = await deleteVideos({ targets: [target] });
  return NextResponse.json(result, { status: statusFor(result) });
}
