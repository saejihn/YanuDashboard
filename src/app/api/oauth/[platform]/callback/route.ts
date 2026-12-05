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
    const prevAccount = await store.getPlatformAccount(platform);
    const prevBlocked = Array.isArray(prevAccount?.metadata?.blockedAccountIds)
      ? (prevAccount!.metadata.blockedAccountIds as string[])
      : [];

    const mergedMetadata: Record<string, unknown> = {
      ...exchanged.metadata,
      ...(prevBlocked.length > 0 ? { blockedAccountIds: prevBlocked } : {}),
    };

    // If the auto-selected account was previously marked "Never post", pick the first unblocked eligible account
    let finalExternalId = exchanged.accountExternalId;
    let finalDisplayName = exchanged.displayName;
    let finalHandle = exchanged.handle;
    let finalAvatarUrl = exchanged.avatarUrl;
    let finalAccessTokenEnc = encryptToken(exchanged.accessToken);

    if (prevBlocked.includes(finalExternalId) && Array.isArray(exchanged.metadata.availableAccounts)) {
      const candidates = exchanged.metadata.availableAccounts as Array<{
        id: string;
        displayName: string;
        handle: string;
        avatarUrl: string | null;
        linkedPageId?: string;
        canPost: boolean;
      }>;
      const safeAlt = candidates.find(
        (c) => c.canPost && !prevBlocked.includes(c.id),
      );
      if (safeAlt) {
        finalExternalId = safeAlt.id;
        finalDisplayName = safeAlt.displayName;
        finalHandle = safeAlt.handle;
        finalAvatarUrl = safeAlt.avatarUrl;
        if (platform === "facebook") {
          mergedMetadata.pageId = safeAlt.id;
          const pageTokens = exchanged.metadata.pageTokensEnc as
            | Record<string, string>
            | undefined;
          if (pageTokens?.[safeAlt.id]) {
            finalAccessTokenEnc = pageTokens[safeAlt.id];
          }
        } else if (platform === "instagram") {
          mergedMetadata.igUserId = safeAlt.id;
          mergedMetadata.linkedPageId = safeAlt.linkedPageId;
        }
      }
    }

    await store.deletePlatformAccount(platform);
    await store.upsertPlatformAccount({
      platform,
      accountExternalId: finalExternalId,
      displayName: finalDisplayName,
      handle: finalHandle,
      avatarUrl: finalAvatarUrl,
      accessTokenEnc: finalAccessTokenEnc,
      refreshTokenEnc: exchanged.refreshToken
        ? encryptToken(exchanged.refreshToken)
        : null,
      tokenExpiresAt: exchanged.expiresInSec
        ? new Date(Date.now() + exchanged.expiresInSec * 1000)
        : null,
      scopes: exchanged.scopes,
      metadata: mergedMetadata,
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
