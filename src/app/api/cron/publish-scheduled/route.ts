import { NextResponse } from "next/server";
import { authorizeRequest } from "@/lib/api-guard";
import { getEnv } from "@/lib/env";
import { safeEqual } from "@/lib/auth";
import {
  advanceProcessingPosts,
  processDueScheduledTargets,
} from "@/lib/services/publish";
import { discoverExternalVideos, syncRemovedVideos } from "@/lib/services/sync";
import { refreshMetrics } from "@/lib/services/metrics";

async function isAuthorizedCronRequest(req: Request): Promise<boolean> {
  const { cronSecret } = getEnv();
  const authHeader = req.headers.get("authorization") ?? "";
  if (cronSecret && safeEqual(authHeader, `Bearer ${cronSecret}`)) {
    return true;
  }
  const auth = await authorizeRequest(req, "posts:write");
  return auth.ok;
}

async function handleDispatch(req: Request) {
  const allowed = await isAuthorizedCronRequest(req);
  if (!allowed) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const result = await processDueScheduledTargets();
  const advancedPostIds = await advanceProcessingPosts();
  const discoveredVideos = await discoverExternalVideos();
  // Hourly re-checks keep YouTube existence checks (1 unit each) well inside the daily quota.
  const sync = await syncRemovedVideos({ minAgeMinutes: 60 });
  const metrics = await refreshMetrics({ maxAgeMinutes: 60 });
  return NextResponse.json({
    ok: true,
    ...result,
    advancedPostIds,
    discoveredVideos,
    checkedVideos: sync.checked,
    removedVideos: sync.removed,
    metrics,
    checkedAt: new Date().toISOString(),
  });
}

export async function GET(req: Request) {
  return handleDispatch(req);
}

export async function POST(req: Request) {
  return handleDispatch(req);
}
