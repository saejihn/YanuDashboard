import type { Platform } from "@/lib/store/types";

export interface PlatformOverride {
  title?: string;
  description?: string;
  hashtags?: string[];
  appendShortsTag?: boolean;
  privacy?: "public" | "unlisted" | "private";
}

export interface FormatPostInput {
  title?: string;
  description: string;
  hashtags: string[];
  overrides?: Partial<Record<Platform, PlatformOverride>>;
}

export interface FormattedPlatformPost {
  platform: Platform;
  title?: string;
  caption: string;
  hashtags: string[];
  charCount: number;
  maxChars: number;
  privacy: "public" | "unlisted" | "private";
  warnings: string[];
}

const MAX_CHARS_BY_PLATFORM: Record<Platform, number> = {
  youtube: 5000,
  instagram: 2200,
  facebook: 63206,
  tiktok: 2200,
};

const YOUTUBE_MAX_TITLE = 100;

export interface PlatformHashtagRule {
  recommendedRange: string;
  maxLimit: number | null;
  note: string;
  defaultTags: string[];
}

export const PLATFORM_HASHTAG_RULES: Record<Platform, PlatformHashtagRule> = {
  youtube: {
    recommendedRange: "1–3 tags",
    maxLimit: 15,
    note: "Shows first 3 above title; >15 tags are ignored. #Shorts auto-added.",
    defaultTags: ["Shorts"],
  },
  instagram: {
    recommendedRange: "3–5 tags",
    maxLimit: 30,
    note: "Max 30 tags; 3–5 niche tags perform best on Reels.",
    defaultTags: ["reels"],
  },
  facebook: {
    recommendedRange: "3–5 tags",
    maxLimit: null,
    note: "3–5 relevant tags in description; avoid YouTube-only #Shorts.",
    defaultTags: ["reels"],
  },
  tiktok: {
    recommendedRange: "3–5 tags",
    maxLimit: null,
    note: "Counts toward the 2,200-char caption limit.",
    defaultTags: ["fyp"],
  },
};

/** Cuts to `max` characters without splitting an emoji (a lone surrogate breaks JSON APIs and Postgres). */
export function truncateText(text: string, max: number): string {
  const chars = Array.from(text);
  return chars.length <= max ? text : chars.slice(0, max).join("");
}

export function normalizeHashtagToken(raw: string): string {
  const stripped = raw.trim().replace(/^#+/, "");
  const cleaned = stripped.replace(/[^a-zA-Z0-9_]/g, "");
  return cleaned;
}

export function normalizeHashtags(input: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of input) {
    const token = normalizeHashtagToken(item);
    if (!token) continue;
    const key = token.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(token);
  }
  return result;
}

export function extractInlineHashtags(text: string): string[] {
  const matches = text.match(/#[a-zA-Z0-9_]+/g) ?? [];
  return normalizeHashtags(matches);
}

export function formatPostForPlatform(
  platform: Platform,
  input: FormatPostInput,
): FormattedPlatformPost {
  const override = input.overrides?.[platform];
  const baseDescription = (override?.description ?? input.description ?? "").trim();
  const inlineTags = extractInlineHashtags(baseDescription);
  const chipTags = normalizeHashtags(override?.hashtags ?? input.hashtags ?? []);

  let mergedTags = normalizeHashtags([...inlineTags, ...chipTags]);
  const warnings: string[] = [];

  if (platform === "youtube") {
    const appendShorts = override?.appendShortsTag !== false;
    if (
      appendShorts &&
      !mergedTags.some((t) => t.toLowerCase() === "shorts")
    ) {
      mergedTags = [...mergedTags, "Shorts"];
    }
  }

  // Only append hashtags that are not already present inline in baseDescription
  const inlineLower = new Set(inlineTags.map((t) => t.toLowerCase()));
  const tagsToAppend = mergedTags.filter(
    (t) => !inlineLower.has(t.toLowerCase()),
  );

  const hashtagSuffix = tagsToAppend.map((t) => `#${t}`).join(" ");
  const caption = [baseDescription, hashtagSuffix]
    .filter((part) => part.length > 0)
    .join(baseDescription.length > 0 && hashtagSuffix.length > 0 ? "\n\n" : "");

  const maxChars = MAX_CHARS_BY_PLATFORM[platform];
  const charCount = caption.length;

  if (charCount > maxChars) {
    warnings.push(
      `Caption exceeds ${maxChars.toLocaleString("en-US")} character limit (${charCount.toLocaleString("en-US")} chars).`,
    );
  }

  let title: string | undefined;
  if (platform === "youtube") {
    const rawTitle = (
      override?.title ??
      input.title ??
      baseDescription.split(/\r?\n/)[0] ??
      "Untitled Reel"
    ).trim();
    if (Array.from(rawTitle).length > YOUTUBE_MAX_TITLE) {
      title = truncateText(rawTitle, YOUTUBE_MAX_TITLE - 1).trimEnd() + "…";
      warnings.push(
        `YouTube title truncated to ${YOUTUBE_MAX_TITLE} characters.`,
      );
    } else {
      title = rawTitle || "Untitled Reel";
    }
    if (mergedTags.length > 15) {
      warnings.push(
        `YouTube ignores all hashtags when more than 15 are used (${mergedTags.length} provided).`,
      );
    } else if (mergedTags.length > 3) {
      warnings.push(
        "YouTube displays only the first 3 hashtags above the video title.",
      );
    }
  }

  if (platform === "instagram" && mergedTags.length > 30) {
    warnings.push(
      `Instagram allows at most 30 hashtags (${mergedTags.length} provided).`,
    );
  }

  return {
    platform,
    title,
    caption,
    hashtags: mergedTags,
    charCount,
    maxChars,
    privacy: override?.privacy ?? "public",
    warnings,
  };
}

export function formatAllPlatforms(
  platforms: Platform[],
  input: FormatPostInput,
): Record<Platform, FormattedPlatformPost> {
  const result = {} as Record<Platform, FormattedPlatformPost>;
  for (const platform of platforms) {
    result[platform] = formatPostForPlatform(platform, input);
  }
  return result;
}
