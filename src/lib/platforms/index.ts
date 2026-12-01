import { isDemoMode } from "@/lib/env";
import type { Platform } from "@/lib/store/types";
import { createDemoAdapter } from "./demo";
import { facebookAdapter } from "./facebook";
import { instagramAdapter } from "./instagram";
import { tiktokAdapter } from "./tiktok";
import type { PlatformAdapter, PlatformCapabilities } from "./types";
import { youtubeAdapter } from "./youtube";

const REAL_ADAPTERS: Record<Platform, PlatformAdapter> = {
  youtube: youtubeAdapter,
  instagram: instagramAdapter,
  facebook: facebookAdapter,
  tiktok: tiktokAdapter,
};

const DEMO_ADAPTERS: Record<Platform, PlatformAdapter> = {
  youtube: createDemoAdapter("youtube"),
  instagram: createDemoAdapter("instagram"),
  facebook: createDemoAdapter("facebook"),
  tiktok: createDemoAdapter("tiktok"),
};

export function getPlatformAdapter(platform: Platform): PlatformAdapter {
  const real = REAL_ADAPTERS[platform];
  if (!real.isConfigured() && isDemoMode()) {
    return DEMO_ADAPTERS[platform];
  }
  return real;
}

export function getRealPlatformAdapter(platform: Platform): PlatformAdapter {
  return REAL_ADAPTERS[platform];
}

export function getPlatformCapabilities(
  platform: Platform,
): PlatformCapabilities {
  return getPlatformAdapter(platform).capabilities;
}
