import { createHash, randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import { requireOwnerSession } from "@/lib/auth";
import { getEnv } from "@/lib/env";
import { getPlatformAdapter } from "@/lib/platforms";
import { ALL_PLATFORMS, type Platform } from "@/lib/store/types";

const OAUTH_STATE_COOKIE = "yanu_oauth_state";

function isPlatform(value: string): value is Platform {
  return ALL_PLATFORMS.includes(value as Platform);
}

export async function GET(
  req: Request,
  context: { params: Promise<{ platform: string }> },
) {
  if (!requireOwnerSession(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { platform } = await context.params;
  if (!isPlatform(platform)) {
    return NextResponse.json({ error: "Unknown platform" }, { status: 400 });
  }

  const adapter = getPlatformAdapter(platform);
  if (!adapter.isConfigured()) {
    return NextResponse.json(
      {
        error: `${platform} OAuth credentials are not configured in environment variables.`,
      },
      { status: 400 },
    );
  }

  const state = randomBytes(24).toString("base64url");
  const codeVerifier = randomBytes(32).toString("base64url");
  const codeChallenge = createHash("sha256")
    .update(codeVerifier)
    .digest("base64url");

  const authUrl = adapter.getAuthUrl(state, codeChallenge);
  const redirectTarget = authUrl.startsWith("http")
    ? authUrl
    : `${getEnv().appUrl}${authUrl}`;

  const res = NextResponse.redirect(redirectTarget);
  res.cookies.set(
    OAUTH_STATE_COOKIE,
    JSON.stringify({ platform, state, codeVerifier }),
    {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      maxAge: 600,
      path: "/",
    },
  );
  return res;
}
