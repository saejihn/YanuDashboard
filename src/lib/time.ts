// Asia/Manila is UTC+8 with no daylight saving, so a fixed offset is exact.
const MANILA_OFFSET_MS = 8 * 60 * 60 * 1000;

/** Calendar day (YYYY-MM-DD) in Asia/Manila. */
export function manilaDay(at: Date = new Date()): string {
  return new Date(at.getTime() + MANILA_OFFSET_MS).toISOString().slice(0, 10);
}

/** Shift a YYYY-MM-DD day by n days. */
export function addDays(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Previous complete 28-day window and the one before it, ending yesterday (Manila). */
export function last28Windows(now: Date = new Date()) {
  const today = manilaDay(now);
  return {
    last: { start: addDays(today, -28), end: addDays(today, -1) },
    prev: { start: addDays(today, -56), end: addDays(today, -29) },
  };
}
