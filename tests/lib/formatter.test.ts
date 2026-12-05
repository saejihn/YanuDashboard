import { describe, expect, it } from "vitest";
import {
  extractInlineHashtags,
  formatAllPlatforms,
  formatPostForPlatform,
  normalizeHashtags,
} from "@/lib/platforms/formatter";

describe("hashtag normalization and platform formatter", () => {
  it("normalizes and deduplicates mixed inline and chip hashtags without double ##", () => {
    expect(
      normalizeHashtags(["#Reels", "reels", "##Creator Tips", "  setup_2026 ", ""]),
    ).toEqual(["Reels", "CreatorTips", "setup_2026"]);

    expect(extractInlineHashtags("Desk tour #setup #Reels today!")).toEqual([
      "setup",
      "Reels",
    ]);

    const formatted = formatPostForPlatform("instagram", {
      description: "Desk tour #setup today",
      hashtags: ["#setup", "reels"],
    });
    expect(formatted.hashtags).toEqual(["setup", "reels"]);
    expect(formatted.caption).toContain("#setup");
    expect(formatted.caption).toContain("#reels");
    expect(formatted.caption).not.toContain("##");
    // Should not repeat #setup twice in caption
    expect(formatted.caption.match(/#setup/gi)?.length).toBe(1);
  });

  it("formats YouTube Shorts with 100-char title truncation, #Shorts tag, and hashtag display note", () => {
    const longTitle = "A".repeat(120);
    const yt = formatPostForPlatform("youtube", {
      title: longTitle,
      description: "Quick breakdown of our vertical rig.",
      hashtags: ["lighting", "camera", "rig", "studio"],
    });

    expect(yt.title?.length).toBeLessThanOrEqual(100);
    expect(yt.hashtags.map((h) => h.toLowerCase())).toContain("shorts");
    expect(yt.caption).toContain("#Shorts");
    expect(yt.warnings.some((w) => w.includes("first 3 hashtags"))).toBe(true);
    expect(yt.warnings.some((w) => w.includes("100"))).toBe(true);
  });

  it("warns when Instagram hashtags exceed 30 without throwing", () => {
    const manyTags = Array.from({ length: 32 }, (_, i) => `tag${i + 1}`);
    const ig = formatPostForPlatform("instagram", {
      description: "Lots of tags",
      hashtags: manyTags,
    });

    expect(ig.hashtags).toHaveLength(32);
    expect(ig.warnings.some((w) => w.includes("30"))).toBe(true);
  });

  it("respects per-platform overrides and flags 2200-char limits on TikTok and Instagram", () => {
    const longText = "x".repeat(2210);
    const all = formatAllPlatforms(["youtube", "instagram", "facebook", "tiktok"], {
      title: "Studio Tour",
      description: longText,
      hashtags: ["studio"],
      overrides: {
        facebook: { description: "Short FB caption" },
        youtube: { appendShortsTag: false },
      },
    });

    expect(all.instagram.warnings.some((w) => w.includes("2,200"))).toBe(true);
    expect(all.tiktok.warnings.some((w) => w.includes("2,200"))).toBe(true);
    expect(all.facebook.caption).toContain("Short FB caption");
    expect(all.youtube.caption).not.toContain("#Shorts");
  });

  it("supports separate per-platform hashtags and warns when YouTube exceeds 15 tags", () => {
    const sixteenTags = Array.from({ length: 16 }, (_, i) => `yt${i + 1}`);
    const all = formatAllPlatforms(["youtube", "instagram", "facebook"], {
      title: "Lighting Setup",
      description: "Clean dark wall setup",
      hashtags: ["fallback"],
      overrides: {
        youtube: { hashtags: sixteenTags, appendShortsTag: false },
        instagram: { hashtags: ["reels", "creator"] },
        facebook: { hashtags: ["fbreels"] },
      },
    });

    expect(all.youtube.hashtags).toHaveLength(16);
    expect(all.youtube.warnings.some((w) => w.includes("more than 15"))).toBe(true);
    expect(all.instagram.hashtags).toEqual(["reels", "creator"]);
    expect(all.facebook.hashtags).toEqual(["fbreels"]);
    expect(all.facebook.caption).not.toContain("#fallback");
  });
});
