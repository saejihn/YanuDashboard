import { describe, expect, it } from "vitest";
import {
  defaultSelectedPlatforms,
  formatDurationSec,
  formatFileSizeBytes,
  parseHashtagInput,
} from "@/lib/ui/composer-helpers";

describe("composer UI helpers", () => {
  it("parses space/comma separated hashtag input into clean normalized tags", () => {
    expect(parseHashtagInput("#filmmaking, lighting  #Reels, #filmmaking")).toEqual([
      "filmmaking",
      "lighting",
      "Reels",
    ]);
  });

  it("defaults selected platforms to connected primary platforms (YT, IG, FB) and leaves optional TikTok opt-in", () => {
    expect(
      defaultSelectedPlatforms([
        { platform: "youtube", connected: true },
        { platform: "instagram", connected: true },
        { platform: "facebook", connected: false },
        { platform: "tiktok", connected: true },
      ]),
    ).toEqual(["youtube", "instagram"]);
  });

  it("formats tabular duration and file sizes consistently", () => {
    expect(formatDurationSec(34)).toBe("0:34");
    expect(formatDurationSec(125)).toBe("2:05");
    expect(formatFileSizeBytes(18_420_000)).toBe("17.6 MB");
  });
});
