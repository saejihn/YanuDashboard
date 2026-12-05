import { Facebook, Instagram, Music2, Youtube, type LucideIcon } from "lucide-react";
import type { Platform } from "@/lib/store/types";

export const PLATFORM_IDENTITY: Record<
  Platform,
  { label: string; color: string; Icon: LucideIcon }
> = {
  youtube: { label: "YouTube", color: "#FF0000", Icon: Youtube },
  facebook: { label: "Facebook", color: "#1877F2", Icon: Facebook },
  instagram: { label: "Instagram", color: "#E1306C", Icon: Instagram },
  tiktok: { label: "TikTok", color: "#25F4EE", Icon: Music2 },
};

export function PlatformBadge({
  platform,
  size = "sm",
  showLabel = true,
  solid = false,
  label: labelOverride,
}: {
  platform: Platform;
  size?: "sm" | "md";
  showLabel?: boolean;
  /** With showLabel={false}: a solid brand-colour circle with a white icon. */
  solid?: boolean;
  /** Text for the pill, e.g. "YouTube Shorts"; defaults to the platform name. */
  label?: string;
}) {
  const { color, Icon } = PLATFORM_IDENTITY[platform];
  const label = labelOverride ?? PLATFORM_IDENTITY[platform].label;
  const px = size === "md" ? 16 : 13;
  // TikTok's cyan is too light for white text.
  const fg = platform === "tiktok" ? "#111" : "#fff";
  if (solid && !showLabel) {
    const box = size === "md" ? 26 : 22;
    return (
      <span
        title={label}
        className="inline-flex shrink-0 items-center justify-center rounded-full"
        style={{ backgroundColor: color, color: fg, width: box, height: box }}
      >
        <Icon style={{ width: px - 1, height: px - 1 }} strokeWidth={2} aria-hidden />
        <span className="sr-only">{label}</span>
      </span>
    );
  }
  if (showLabel) {
    // Solid brand pill: one flat colour, no border.
    return (
      <span
        className="inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-medium leading-4"
        style={{ backgroundColor: color, color: fg }}
      >
        <Icon style={{ width: px - 2, height: px - 2 }} strokeWidth={2} aria-hidden />
        {label}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1" title={label}>
      <Icon style={{ color, width: px, height: px }} strokeWidth={1.75} aria-hidden />
      <span className="sr-only">{label}</span>
    </span>
  );
}
