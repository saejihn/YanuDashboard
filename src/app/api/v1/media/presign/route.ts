import { NextResponse } from "next/server";
import { z } from "zod";
import { authorizeRequest } from "@/lib/api-guard";
import { createPresignedUpload } from "@/lib/media/s3";

const MAX_UPLOAD_BYTES = 4 * 1024 ** 3;

const presignSchema = z.object({
  filename: z.string().trim().min(1).max(200),
  mimeType: z.string().trim().regex(/^video\//, "Only video uploads are allowed").default("video/mp4"),
  // Signed into the upload URL, so storage rejects anything bigger than declared.
  sizeBytes: z.number().int().positive().max(MAX_UPLOAD_BYTES, "Video is larger than 4 GB"),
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
