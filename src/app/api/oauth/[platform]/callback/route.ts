import { NextResponse } from "next/server";
import { parseCookieHeader, requireOwnerSession } from "@/lib/auth";
import { encryptToken } from "@/lib/crypto";
import { getEnv } from "@/lib/env";
import { getPlatformAdapter } from "@/lib/platforms";
import { getStore } from "@/lib/store";
import { ALL_PLATFORMS, type Platform } from "@/lib/store/types";

const OAUTH_STATE_COOKIE = "yanu_oauth_state";

function isPlatform(value: string): value is Platform {
  return ALL_PLATFORMS.includes(value as Platform);
}

export async function GET(
  req: Request,
  context: { params: Promise<{ platform: string }> },
) {
  const appUrl = getEnv().appUrl;
  if (!requireOwnerSession(req)) {
    return NextResponse.redirect(`${appUrl}/login`);
  }

  const { platform } = await context.params;
  if (!isPlatform(platform)) {
    return NextResponse.redirect(
      `${appUrl}/connections?error=${encodeURIComponent("Unknown platform")}`,
    );
  }

  const url = new URL(req.url);
  const errorParam = url.searchParams.get("error");
  if (errorParam) {
    return NextResponse.redirect(
      `${appUrl}/connections?error=${encodeURIComponent(errorParam)}`,
    );
  }

  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const cookies = parseCookieHeader(req.headers.get("cookie"));
  const rawStateCookie = cookies[OAUTH_STATE_COOKIE];

  if (!code || !state || !rawStateCookie) {
    return NextResponse.redirect(
      `${appUrl}/connections?error=${encodeURIComponent("Missing OAuth state or code")}`,
    );
  }

  let parsed: { platform: string; state: string; codeVerifier?: string };
  try {
    parsed = JSON.parse(rawStateCookie);
  } catch {
    return NextResponse.redirect(
      `${appUrl}/connections?error=${encodeURIComponent("Invalid OAuth state cookie")}`,
    );
  }

  if (parsed.platform !== platform || parsed.state !== state) {
    return NextResponse.redirect(
      `${appUrl}/connections?error=${encodeURIComponent("OAuth state mismatch")}`,
    );
  }

  try {
    const adapter = getPlatformAdapter(platform);
    const exchanged = await adapter.exchangeCode(code, parsed.codeVerifier);
    const store = getStore();
    await store.upsertPlatformAccount({
      platform,
      accountExternalId: exchanged.accountExternalId,
      displayName: exchanged.displayName,
      handle: exchanged.handle,
      avatarUrl: exchanged.avatarUrl,
      accessTokenEnc: encryptToken(exchanged.accessToken),
      refreshTokenEnc: exchanged.refreshToken
        ? encryptToken(exchanged.refreshToken)
        : null,
      tokenExpiresAt: exchanged.expiresInSec
        ? new Date(Date.now() + exchanged.expiresInSec * 1000)
        : null,
      scopes: exchanged.scopes,
      metadata: exchanged.metadata,
      status: "connected",
    });

    const res = NextResponse.redirect(
      `${appUrl}/connections?connected=${encodeURIComponent(platform)}`,
    );
    res.cookies.delete(OAUTH_STATE_COOKIE);
    return res;
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "OAuth exchange failed";
    const res = NextResponse.redirect(
      `${appUrl}/connections?error=${encodeURIComponent(message)}`,
    );
    res.cookies.delete(OAUTH_STATE_COOKIE);
    return res;
  }
}
