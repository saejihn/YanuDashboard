import { NextResponse } from "next/server";
import { z } from "zod";
import { authorizeRequest } from "@/lib/api-guard";
import { formatAllPlatforms } from "@/lib/platforms/formatter";
import { ALL_PLATFORMS, type Platform } from "@/lib/store/types";

const previewSchema = z.object({
  title: z.string().optional(),
  description: z.string().default(""),
  hashtags: z.array(z.string()).default([]),
  platforms: z
    .array(z.enum(["youtube", "instagram", "facebook", "tiktok"]))
    .optional(),
  overrides: z.record(z.string(), z.record(z.string(), z.unknown())).optional(),
});

export async function POST(req: Request) {
  const auth = await authorizeRequest(req, "posts:read");
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = previewSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid payload" },
      { status: 400 },
    );
  }

  const platforms = (parsed.data.platforms ?? ALL_PLATFORMS) as Platform[];
  const previews = formatAllPlatforms(platforms, {
    title: parsed.data.title,
    description: parsed.data.description,
    hashtags: parsed.data.hashtags,
    overrides: parsed.data.overrides,
  });

  return NextResponse.json({ previews });
}
