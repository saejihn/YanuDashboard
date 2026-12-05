import { NextResponse } from "next/server";
import { z } from "zod";
import { authorizeRequest } from "@/lib/api-guard";
import { requireOwnerSession } from "@/lib/auth";
import { isDemoMode } from "@/lib/env";
import {
  getPlatformAdapter,
  getRealPlatformAdapter,
  isEffectiveAccountForPlatform,
} from "@/lib/platforms";
import type { BoundAccountOption } from "@/lib/platforms/types";
import { getStore } from "@/lib/store";
import { ALL_PLATFORMS, type Platform } from "@/lib/store/types";

function extractAvailableAccounts(
  metadata: Record<string, unknown> | undefined,
): BoundAccountOption[] {
  const raw = metadata?.availableAccounts;
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
    .map((item) => ({
      id: String(item.id ?? ""),
      displayName: String(item.displayName ?? ""),
      handle: String(item.handle ?? ""),
      avatarUrl: typeof item.avatarUrl === "string" ? item.avatarUrl : null,
      linkedPageId:
        typeof item.linkedPageId === "string" ? item.linkedPageId : undefined,
      linkedPageName:
        typeof item.linkedPageName === "string"
          ? item.linkedPageName
          : undefined,
      canPost: Boolean(item.canPost),
      reason: typeof item.reason === "string" ? item.reason : undefined,
    }))
    .filter((item) => item.id.length > 0);
}

const patchAccountSchema = z.object({
  action: z.enum(["select", "block", "unblock"]).default("select"),
  platform: z.enum(["facebook", "instagram"]),
  accountId: z.string().min(1),
});

function extractBlockedAccountIds(
  metadata: Record<string, unknown> | undefined,
): string[] {
  const raw = metadata?.blockedAccountIds;
  if (!Array.isArray(raw)) return [];
  return raw.map(String).filter(Boolean);
}

export async function GET(req: Request) {
  const auth = await authorizeRequest(req, "posts:read");
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const accounts = (await getStore().listPlatformAccounts()).filter(
    isEffectiveAccountForPlatform,
  );
  const byPlatform = new Map(accounts.map((a) => [a.platform, a]));

  const platforms = ALL_PLATFORMS.map((platform) => {
    const acc = byPlatform.get(platform) ?? null;
    const adapter = getPlatformAdapter(platform);
    const real = getRealPlatformAdapter(platform);
    return {
      platform,
      connected: Boolean(acc),
      configured: real.isConfigured(),
      demoMode: isDemoMode() && !real.isConfigured(),
      capabilities: adapter.capabilities,
      account: acc
        ? {
            id: acc.id,
            accountExternalId: acc.accountExternalId,
            displayName: acc.displayName,
            handle: acc.handle,
            avatarUrl: acc.avatarUrl,
            status: acc.status,
            tokenExpiresAt: acc.tokenExpiresAt,
            scopes: acc.scopes,
            availableAccounts: extractAvailableAccounts(acc.metadata),
            blockedAccountIds: extractBlockedAccountIds(acc.metadata),
          }
        : null,
    };
  });

  return NextResponse.json({ platforms });
}

export async function PATCH(req: Request) {
  if (!requireOwnerSession(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = patchAccountSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid payload" },
      { status: 400 },
    );
  }

  const { action, platform, accountId } = parsed.data;
  const store = getStore();
  const existing = await store.getPlatformAccount(platform);
  if (!existing) {
    return NextResponse.json(
      { error: `No ${platform} account connected` },
      { status: 404 },
    );
  }

  const candidates = extractAvailableAccounts(existing.metadata);
  const chosen = candidates.find((c) => c.id === accountId);
  if (!chosen) {
    return NextResponse.json(
      { error: "Selected account was not found in your bound Meta accounts" },
      { status: 404 },
    );
  }

  const pageTokensEnc =
    existing.metadata.pageTokensEnc &&
    typeof existing.metadata.pageTokensEnc === "object"
      ? (existing.metadata.pageTokensEnc as Record<string, string>)
      : {};

  let blockedIds = extractBlockedAccountIds(existing.metadata);
  let activeCandidate: BoundAccountOption =
    candidates.find((c) => c.id === existing.accountExternalId) ?? chosen;

  if (action === "block") {
    if (!blockedIds.includes(accountId)) {
      blockedIds = [...blockedIds, accountId];
    }
    if (existing.accountExternalId === accountId) {
      const safeAlt = candidates.find(
        (c) => c.canPost && !blockedIds.includes(c.id),
      );
      if (safeAlt) {
        activeCandidate = safeAlt;
      }
    }
  } else if (action === "unblock") {
    blockedIds = blockedIds.filter((id) => id !== accountId);
  } else {
    // action === "select"
    if (blockedIds.includes(accountId)) {
      return NextResponse.json(
        {
          error:
            "This account is marked 'Never post'. Unblock it first if you want to post there.",
        },
        { status: 400 },
      );
    }
    if (!chosen.canPost) {
      return NextResponse.json(
        {
          error:
            chosen.reason ??
            "This bound account is not eligible for direct posting.",
        },
        { status: 400 },
      );
    }
    activeCandidate = chosen;
  }

  const nextAccessTokenEnc =
    platform === "facebook" && pageTokensEnc[activeCandidate.id]
      ? pageTokensEnc[activeCandidate.id]
      : existing.accessTokenEnc;

  const nextMetadata: Record<string, unknown> = {
    ...existing.metadata,
    blockedAccountIds: blockedIds,
    ...(platform === "facebook"
      ? { pageId: activeCandidate.id }
      : {
          igUserId: activeCandidate.id,
          linkedPageId: activeCandidate.linkedPageId,
        }),
  };

  await store.deletePlatformAccount(platform);
  const updated = await store.upsertPlatformAccount({
    platform,
    accountExternalId: activeCandidate.id,
    displayName: activeCandidate.displayName,
    handle: activeCandidate.handle,
    avatarUrl: activeCandidate.avatarUrl,
    accessTokenEnc: nextAccessTokenEnc,
    refreshTokenEnc: existing.refreshTokenEnc,
    tokenExpiresAt: existing.tokenExpiresAt,
    scopes: existing.scopes,
    metadata: nextMetadata,
    status: "connected",
  });

  return NextResponse.json({
    account: {
      id: updated.id,
      accountExternalId: updated.accountExternalId,
      displayName: updated.displayName,
      handle: updated.handle,
      avatarUrl: updated.avatarUrl,
      status: updated.status,
      tokenExpiresAt: updated.tokenExpiresAt,
      scopes: updated.scopes,
      availableAccounts: extractAvailableAccounts(updated.metadata),
      blockedAccountIds: extractBlockedAccountIds(updated.metadata),
    },
  });
}

export async function DELETE(req: Request) {
  if (!requireOwnerSession(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const url = new URL(req.url);
  const platform = url.searchParams.get("platform") as Platform | null;
  if (!platform || !ALL_PLATFORMS.includes(platform)) {
    return NextResponse.json({ error: "Valid platform required" }, { status: 400 });
  }
  await getStore().deletePlatformAccount(platform);
  return NextResponse.json({ ok: true });
}
