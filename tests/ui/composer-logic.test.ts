import { describe, expect, it } from "vitest";
import {
  buildSubmitActionLabel,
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

  it("builds accurate submit labels for immediate, scheduled, and mixed platform plans", () => {
    expect(
      buildSubmitActionLabel(["youtube", "instagram", "facebook"], {}),
    ).toBe("Publish to 3 platforms");

    expect(
      buildSubmitActionLabel(["youtube", "instagram"], {
        youtube: "2026-12-03T10:00:00.000Z",
        instagram: "2026-12-03T12:00:00.000Z",
      }),
    ).toBe("Schedule for 2 platforms");

    expect(
      buildSubmitActionLabel(["youtube", "instagram", "facebook"], {
        youtube: null,
        instagram: "2026-12-03T12:00:00.000Z",
        facebook: "2026-12-03T14:00:00.000Z",
      }),
    ).toBe("Publish 1 · Schedule 2");
  });
});
