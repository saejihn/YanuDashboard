import { NextResponse, after } from "next/server";
import { authorizeRequest } from "@/lib/api-guard";
import { runOnce } from "@/lib/concurrency";
import { getMetricsDashboard, refreshMetrics } from "@/lib/services/metrics";

const STALE_MS = 15 * 60_000;
const refresh = (maxAgeMinutes: number) => runOnce("metrics-refresh", () => refreshMetrics({ maxAgeMinutes }));

export async function GET(req: Request) {
  const auth = await authorizeRequest(req, "posts:read");
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });

  // The Refresh button waits for fresh numbers.
  if (new URL(req.url).searchParams.get("force") === "1") {
    await refresh(0);
    return NextResponse.json({ ...(await getMetricsDashboard()), refreshing: false });
  }

  const dashboard = await getMetricsDashboard();
  if (!dashboard.updatedAt) {
    // Nothing stored yet: the first load has to wait for the platforms.
    await refresh(0);
    return NextResponse.json({ ...(await getMetricsDashboard()), refreshing: false });
  }
  // Otherwise answer from stored numbers now and refresh stale ones after the response.
  const stale = Date.now() - new Date(dashboard.updatedAt).getTime() > STALE_MS;
  if (stale) after(() => refresh(15).then(() => undefined));
  return NextResponse.json({ ...dashboard, refreshing: stale });
}
