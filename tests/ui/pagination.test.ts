import { describe, expect, it } from "vitest";
import { paginate } from "@/lib/ui/pagination";

describe("paginate", () => {
  const items = Array.from({ length: 45 }, (_, i) => i + 1);

  it("returns the requested page with its range", () => {
    expect(paginate(items, 2, 20)).toEqual({ pageItems: items.slice(20, 40), page: 2, pageCount: 3, from: 21, to: 40, total: 45 });
  });

  it("clamps a page past the end (e.g. after items were removed)", () => {
    const p = paginate(items, 9, 20);
    expect(p.page).toBe(3);
    expect(p.pageItems).toEqual([41, 42, 43, 44, 45]);
  });

  it("handles an empty list as one empty page", () => {
    expect(paginate([], 1, 10)).toEqual({ pageItems: [], page: 1, pageCount: 1, from: 0, to: 0, total: 0 });
  });
});
