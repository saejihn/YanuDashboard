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
}: {
  platform: Platform;
  size?: "sm" | "md";
  showLabel?: boolean;
}) {
  const { label, color, Icon } = PLATFORM_IDENTITY[platform];
  const px = size === "md" ? 16 : 13;
  if (showLabel) {
    // Solid brand pill: one flat colour, no border. TikTok's cyan is too light for white text.
    const fg = platform === "tiktok" ? "#111" : "#fff";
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
