import { describe, expect, it } from "vitest";
import { addDays, last28Windows, manilaDay } from "@/lib/time";

describe("Manila day helpers", () => {
  it("manilaDay rolls over at 16:00 UTC (midnight in Manila)", () => {
    expect(manilaDay(new Date("2026-12-04T15:59:00Z"))).toBe("2026-12-04");
    expect(manilaDay(new Date("2026-12-04T16:00:00Z"))).toBe("2026-12-05");
  });

  it("addDays crosses month boundaries", () => {
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
  });

  it("last28Windows ends yesterday and covers two back-to-back 28-day windows", () => {
    const w = last28Windows(new Date("2026-12-05T02:00:00Z"));
    expect(w.last).toEqual({ start: "2026-11-07", end: "2026-12-04" });
    expect(w.prev).toEqual({ start: "2026-10-10", end: "2026-11-06" });
  });
});
