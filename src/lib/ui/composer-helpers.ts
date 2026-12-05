import { normalizeHashtags } from "@/lib/platforms/formatter";
import { PRIMARY_PLATFORMS, type Platform } from "@/lib/store/types";

export function parseHashtagInput(raw: string): string[] {
  const parts = raw
    .split(/[\s,]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  return normalizeHashtags(parts);
}

export function defaultSelectedPlatforms(
  statuses: Array<{ platform: Platform; connected: boolean }>,
): Platform[] {
  const connectedSet = new Set(
    statuses.filter((s) => s.connected).map((s) => s.platform),
  );
  const primaries = PRIMARY_PLATFORMS.filter((p) => connectedSet.has(p));
  return primaries.length > 0 ? primaries : [...PRIMARY_PLATFORMS];
}

export function formatDurationSec(seconds: number | null | undefined): string {
  if (seconds == null || !Number.isFinite(seconds) || seconds < 0) return "0:00";
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

export function formatFileSizeBytes(bytes: number | null | undefined): string {
  if (!bytes || bytes <= 0) return "0 MB";
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(0)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function toDateTimeLocalValue(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function localDateTimeToIso(value: string | null | undefined): string | null {
  if (!value || !value.trim()) return null;
  const dt = new Date(value);
  if (Number.isNaN(dt.getTime())) return null;
  return dt.toISOString();
}

export function formatScheduledLabel(isoOrLocal: string | null | undefined): string | null {
  if (!isoOrLocal) return null;
  const dt = new Date(isoOrLocal);
  if (Number.isNaN(dt.getTime())) return null;
  return dt.toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

export function buildSubmitActionLabel(
  selectedPlatforms: Platform[],
  scheduledByPlatform: Partial<Record<Platform, string | null>>,
): string {
  const total = selectedPlatforms.length;
  const scheduledCount = selectedPlatforms.filter((p) =>
    Boolean(scheduledByPlatform[p]),
  ).length;
  const immediateCount = total - scheduledCount;

  if (scheduledCount === 0) {
    return `Publish to ${total} ${total === 1 ? "platform" : "platforms"}`;
  }
  if (immediateCount === 0) {
    return `Schedule for ${scheduledCount} ${scheduledCount === 1 ? "platform" : "platforms"}`;
  }
  return `Publish ${immediateCount} · Schedule ${scheduledCount}`;
}

export function filterCommentsByPlatform<T extends { platform: Platform }>(
  comments: T[],
  filter: Platform | "all",
): T[] {
  return filter === "all" ? comments : comments.filter((c) => c.platform === filter);
}

export function commentPlatformFilters(platforms: Platform[]): Array<Platform | "all"> {
  return ["all", ...platforms.filter((p) => p !== "tiktok")];
}
