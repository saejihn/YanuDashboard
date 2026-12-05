import { describe, expect, it } from "vitest";
import { mapLimit, runOnce } from "@/lib/concurrency";

const tick = () => new Promise((r) => setTimeout(r, 5));

describe("mapLimit", () => {
  it("keeps input order and never exceeds the limit", async () => {
    let active = 0;
    let peak = 0;
    const out = await mapLimit([5, 1, 4, 2, 3], 2, async (n) => {
      active++;
      peak = Math.max(peak, active);
      await new Promise((r) => setTimeout(r, n * 3));
      active--;
      return n * 10;
    });
    expect(out).toEqual([50, 10, 40, 20, 30]);
    expect(peak).toBe(2);
  });

  it("handles an empty list", async () => {
    expect(await mapLimit([], 3, async (n: number) => n)).toEqual([]);
  });
});

describe("runOnce", () => {
  it("shares one in-flight run per key and allows a new run afterwards", async () => {
    let runs = 0;
    const job = async () => {
      runs++;
      await tick();
      return runs;
    };
    const [a, b] = await Promise.all([runOnce("k", job), runOnce("k", job)]);
    expect([a, b]).toEqual([1, 1]);
    expect(await runOnce("k", job)).toBe(2);
  });

  it("clears the key when the run fails", async () => {
    await expect(runOnce("f", async () => { throw new Error("boom"); })).rejects.toThrow("boom");
    expect(await runOnce("f", async () => "ok")).toBe("ok");
  });
});
