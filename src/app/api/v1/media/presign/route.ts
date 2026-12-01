import { NextResponse } from "next/server";
import { z } from "zod";
import { authorizeRequest } from "@/lib/api-guard";
import { createPresignedUpload } from "@/lib/media/s3";

const presignSchema = z.object({
  filename: z.string().trim().min(1).max(200),
  mimeType: z.string().trim().default("video/mp4"),
  sizeBytes: z.number().int().nonnegative().default(0),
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

  const parsed = presignSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid payload" },
      { status: 400 },
    );
  }

  const presigned = await createPresignedUpload(parsed.data);
  return NextResponse.json(presigned);
}
