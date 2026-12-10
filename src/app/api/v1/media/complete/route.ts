import { NextResponse } from "next/server";
import { z } from "zod";
import { authorizeRequest } from "@/lib/api-guard";
import { STAGED_KEY_PATTERN, validatePublicVideoUrl } from "@/lib/media/s3";
import { getStore } from "@/lib/store";

const completeSchema = z.object({
  filename: z.string().trim().min(1).max(200),
  mimeType: z.string().trim().default("video/mp4"),
  sizeBytes: z.number().int().nonnegative().default(0),
  durationSec: z.number().int().nonnegative().nullable().optional(),
  width: z.number().int().positive().nullable().optional(),
  height: z.number().int().positive().nullable().optional(),
  storageKey: z.string().regex(STAGED_KEY_PATTERN, "Unknown storage key").nullable().optional(),
  publicUrl: z.string().min(1),
  thumbnailUrl: z.string().nullable().optional(),
});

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

  const parsed = completeSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid payload" },
      { status: 400 },
    );
  }

  try {
    const publicUrl = validatePublicVideoUrl(parsed.data.publicUrl);
    const media = await getStore().createMediaAsset({
      filename: parsed.data.filename,
      mimeType: parsed.data.mimeType,
      sizeBytes: parsed.data.sizeBytes,
      durationSec: parsed.data.durationSec ?? null,
      width: parsed.data.width ?? null,
      height: parsed.data.height ?? null,
      storageKey: parsed.data.storageKey ?? null,
      publicUrl,
      thumbnailUrl: parsed.data.thumbnailUrl ?? null,
    });
    return NextResponse.json({ media }, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to register media" },
      { status: 400 },
    );
  }
}
