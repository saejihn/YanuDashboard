import { describe, expect, it } from "vitest";
import { inPublishedRange, rangeTotals } from "@/lib/ui/date-range";

// 2026-12-07 10:00 in Manila
const now = new Date("2026-12-07T02:00:00Z");

describe("inPublishedRange", () => {
  it("all time keeps everything", () => {
    expect(inPublishedRange("2020-01-01T00:00:00Z", { preset: "all" }, now)).toBe(true);
  });

  it("last 7 days counts today and the 6 days before, by Manila calendar day", () => {
    expect(inPublishedRange("2026-12-01T00:30:00+08:00", { preset: "7" }, now)).toBe(true);
    expect(inPublishedRange("2026-11-30T23:30:00+08:00", { preset: "7" }, now)).toBe(false);
  });

  it("custom range is inclusive on both ends, in Manila days", () => {
    const range = { preset: "custom" as const, from: "2026-11-26", to: "2026-11-28" };
    expect(inPublishedRange("2026-11-25T16:30:00Z", range, now)).toBe(true); // Nov 26 00:30 Manila
    expect(inPublishedRange("2026-11-28T15:59:00Z", range, now)).toBe(true); // Nov 28 23:59 Manila
    expect(inPublishedRange("2026-11-28T16:00:00Z", range, now)).toBe(false); // Nov 29 Manila
  });

  it("an open-ended custom side does not filter", () => {
    expect(inPublishedRange("2020-01-01T00:00:00Z", { preset: "custom", to: "2026-12-01" }, now)).toBe(true);
    expect(inPublishedRange("2026-12-05T00:00:00Z", { preset: "custom", from: "2026-12-01" }, now)).toBe(true);
  });
});

describe("rangeTotals", () => {
  const cell = (views: number | undefined, likes?: number, status: "live" | "removed" = "live") => ({
    remotePostId: "x",
    remoteUrl: null,
    status,
    metrics: { views, likes },
  });
  const rows = [
    { perPlatform: { youtube: cell(100, 5), facebook: cell(50) } },
    { perPlatform: { youtube: cell(10, 1, "removed") } },
    { perPlatform: { instagram: cell(undefined, 3) } },
  ];

  it("sums the given rows per metric, skipping removed copies, and counts live videos", () => {
    const t = rangeTotals(rows, "all");
    expect(t.views).toBe(150);
    expect(t.likes).toBe(8);
    expect(t.comments).toBeNull();
    expect(t.videosLive).toBe(3);
    expect(t.share).toEqual([
      { platform: "youtube", views: 100 },
      { platform: "facebook", views: 50 },
    ]);
  });

  it("limits to one platform on its tab", () => {
    const t = rangeTotals(rows, "youtube");
    expect(t.views).toBe(100);
    expect(t.likes).toBe(5);
    expect(t.videosLive).toBe(1);
  });
});
