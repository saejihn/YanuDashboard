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
  return (
    <span className="inline-flex items-center gap-1" title={label}>
      <Icon style={{ color, width: px, height: px }} strokeWidth={1.75} aria-hidden />
      {showLabel ? <span>{label}</span> : <span className="sr-only">{label}</span>}
    </span>
  );
}
