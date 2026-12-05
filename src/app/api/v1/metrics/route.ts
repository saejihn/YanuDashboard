import { NextResponse } from "next/server";
import { authorizeRequest } from "@/lib/api-guard";
import { getMetricsDashboard, refreshMetrics } from "@/lib/services/metrics";

export async function GET(req: Request) {
  const auth = await authorizeRequest(req, "posts:read");
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const force = new URL(req.url).searchParams.get("force") === "1";
  await refreshMetrics({ maxAgeMinutes: force ? 0 : 15 });
  return NextResponse.json(await getMetricsDashboard());
}
