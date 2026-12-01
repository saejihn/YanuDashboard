import { NextResponse } from "next/server";
import { z } from "zod";
import { requireOwnerSession, type ApiScope } from "@/lib/auth";
import { generateApiKey } from "@/lib/crypto";
import { getStore } from "@/lib/store";

const createKeySchema = z.object({
  name: z.string().trim().min(1).max(80),
  scopes: z
    .array(z.enum(["posts:read", "posts:write", "comments:write"]))
    .min(1)
    .default(["posts:read", "posts:write", "comments:write"]),
});

export async function GET(req: Request) {
  if (!requireOwnerSession(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const keys = await getStore().listApiKeys();
  return NextResponse.json({
    keys: keys.map((k) => ({
      id: k.id,
      name: k.name,
      keyPrefix: k.keyPrefix,
      scopes: k.scopes,
      lastUsedAt: k.lastUsedAt,
      revokedAt: k.revokedAt,
      createdAt: k.createdAt,
    })),
  });
}

export async function POST(req: Request) {
  if (!requireOwnerSession(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const parsed = createKeySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid payload" },
      { status: 400 },
    );
  }

  const generated = generateApiKey();
  const saved = await getStore().createApiKey({
    name: parsed.data.name,
    keyPrefix: generated.prefix,
    keyHash: generated.hash,
    scopes: parsed.data.scopes as ApiScope[],
  });

  return NextResponse.json(
    {
      key: {
        id: saved.id,
        name: saved.name,
        keyPrefix: saved.keyPrefix,
        scopes: saved.scopes,
        createdAt: saved.createdAt,
      },
      rawKey: generated.raw,
    },
    { status: 201 },
  );
}
