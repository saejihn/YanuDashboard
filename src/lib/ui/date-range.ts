import { addDays, manilaDay } from "@/lib/time";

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
