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
