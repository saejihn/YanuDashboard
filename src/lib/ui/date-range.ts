import { addDays, manilaDay } from "@/lib/time";
import type { Platform } from "@/lib/store/types";

export type DateRange =
  | { preset: "all" }
  | { preset: "7" | "30" | "90" }
  /** Inclusive Manila calendar days, YYYY-MM-DD; either side may be open. */
  | { preset: "custom"; from?: string; to?: string };

/** Whether a video published at `publishedAt` falls in the range, compared by Manila calendar day. */
export function inPublishedRange(publishedAt: string, range: DateRange, now: Date = new Date()): boolean {
  if (range.preset === "all") return true;
  const day = manilaDay(new Date(publishedAt));
  if (range.preset === "custom") {
    return (!range.from || day >= range.from) && (!range.to || day <= range.to);
  }
  return day >= addDays(manilaDay(now), 1 - Number(range.preset));
}

type RangeCell = { status: "live" | "removed"; metrics: Partial<Record<"views" | "likes" | "comments", number>> };

/** Totals over the given (already date-filtered) table rows: per metric, null when no video reports it. */
export function rangeTotals(
  rows: Array<{ perPlatform: Partial<Record<Platform, RangeCell>> }>,
  tab: Platform | "all",
) {
  const sums: Record<"views" | "likes" | "comments", number | null> = { views: null, likes: null, comments: null };
  const share = new Map<Platform, number>();
  let videosLive = 0;
  for (const row of rows) {
    for (const [platform, cell] of Object.entries(row.perPlatform) as Array<[Platform, RangeCell]>) {
      if ((tab !== "all" && platform !== tab) || cell.status === "removed") continue;
      videosLive++;
      for (const key of ["views", "likes", "comments"] as const) {
        const v = cell.metrics[key];
        if (typeof v === "number") sums[key] = (sums[key] ?? 0) + v;
      }
      const views = cell.metrics.views;
      if (typeof views === "number") share.set(platform, (share.get(platform) ?? 0) + views);
    }
  }
  return {
    ...sums,
    videosLive,
    share: [...share].map(([platform, views]) => ({ platform, views })).filter((s) => s.views > 0),
  };
}
