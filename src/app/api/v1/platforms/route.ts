import { NextResponse } from "next/server";
import { authorizeRequest } from "@/lib/api-guard";
import { requireOwnerSession } from "@/lib/auth";
import { isDemoMode } from "@/lib/env";
import {
  getPlatformAdapter,
  getRealPlatformAdapter,
} from "@/lib/platforms";
import { getStore } from "@/lib/store";
import { ALL_PLATFORMS, type Platform } from "@/lib/store/types";

export async function GET(req: Request) {
  const auth = await authorizeRequest(req, "posts:read");
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const accounts = await getStore().listPlatformAccounts();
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
            displayName: acc.displayName,
            handle: acc.handle,
            avatarUrl: acc.avatarUrl,
            status: acc.status,
            tokenExpiresAt: acc.tokenExpiresAt,
            scopes: acc.scopes,
          }
        : null,
    };
  });

  return NextResponse.json({ platforms });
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
