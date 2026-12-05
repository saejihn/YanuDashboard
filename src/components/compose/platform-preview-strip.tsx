"use client";

import {
  AlertTriangle,
  Bookmark,
  CalendarClock,
  Heart,
  MessageCircle,
  MoreHorizontal,
  Play,
  Share2,
  ThumbsUp,
} from "lucide-react";
import type { FormattedPlatformPost } from "@/lib/platforms/formatter";
import type { Platform } from "@/lib/store/types";
import { PlatformBadge } from "@/components/ui/platform-badge";
import { formatScheduledLabel } from "@/lib/ui/composer-helpers";

interface PreviewPlatformMeta {
  platform: Platform;
  label: string;
  handle: string;
  tier: "primary" | "optional";
}

function renderCaptionWithHashtags(caption: string) {
  const parts = caption.split(/(#[a-zA-Z0-9_]+)/g);
  return parts.map((part, idx) =>
    part.startsWith("#") ? (
      <span key={idx} className="font-medium text-[#ededed]">
        {part}
      </span>
    ) : (
      <span key={idx}>{part}</span>
    ),
  );
}

function PlatformOverlay({
  platform,
  handle,
  formatted,
}: {
  platform: Platform;
  handle: string;
  formatted: FormattedPlatformPost;
}) {
  return (
    <>
      {/* Right-side engagement rail */}
      <div className="pointer-events-none absolute right-2.5 bottom-16 flex flex-col items-center gap-3.5 text-[#ededed]/90">
        {platform === "youtube" ? (
          <ThumbsUp className="h-4 w-4" strokeWidth={1.5} />
        ) : (
          <Heart className="h-4 w-4" strokeWidth={1.5} />
        )}
        <MessageCircle className="h-4 w-4" strokeWidth={1.5} />
        <Share2 className="h-4 w-4" strokeWidth={1.5} />
        {platform === "tiktok" || platform === "instagram" ? (
          <Bookmark className="h-4 w-4" strokeWidth={1.5} />
        ) : (
          <MoreHorizontal className="h-4 w-4" strokeWidth={1.5} />
        )}
      </div>

      {/* Bottom caption & handle overlay */}
      <div className="preview-fade pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 via-black/45 to-transparent px-3 pt-10 pb-3">
        <div className="flex items-center gap-1.5">
          <span className="h-5 w-5 rounded-full border border-white/20 bg-[#232325]" />
          <span className="truncate text-[12px] font-medium text-[#ededed]">
            {handle}
          </span>
        </div>

        {platform === "youtube" && formatted.title ? (
          <p className="mt-1.5 line-clamp-1 text-[12px] font-medium text-[#ededed]">
            {formatted.title}
          </p>
        ) : null}

        <p className="mt-1 line-clamp-3 whitespace-pre-wrap text-[11px] leading-[15px] text-[#ededed]/85">
          {formatted.caption
            ? renderCaptionWithHashtags(formatted.caption)
            : "Caption and hashtags will appear here"}
        </p>
      </div>
    </>
  );
}

export function PlatformPreviewStrip({
  videoUrl,
  platforms,
  selectedPlatforms,
  formattedByPlatform,
  scheduledByPlatform,
  showSafeZones,
  onToggleSafeZones,
}: {
  videoUrl: string | null;
  platforms: PreviewPlatformMeta[];
  selectedPlatforms: Platform[];
  formattedByPlatform: Record<Platform, FormattedPlatformPost>;
  scheduledByPlatform?: Partial<Record<Platform, string | null>>;
  showSafeZones: boolean;
  onToggleSafeZones: () => void;
}) {
  const selectedSet = new Set(selectedPlatforms);

  return (
    <section className="flex flex-col">
      <div className="mb-4 flex items-center justify-between">
        <div>
          <h2 className="text-[15px] font-medium text-[#34384a]">
            Platform previews
          </h2>
          <p className="mt-0.5 text-[13px] text-[#8c92a8]">
            9:16 vertical framing and caption formatting before publish
          </p>
        </div>

        <button
          type="button"
          onClick={onToggleSafeZones}
          className={`h-8 rounded-full border px-3.5 text-[12px] transition-colors duration-150 ${
            showSafeZones
              ? "border-[#b5c4e2] bg-[#edf2fb] font-medium text-[#454b66] shadow-[inset_0_1px_0_rgba(255,255,255,0.9)]"
              : "aero-btn-secondary text-[#626880]"
          }`}
        >
          {showSafeZones ? "Safe zones on" : "Safe zones off"}
        </button>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {platforms.map((meta) => {
          const formatted = formattedByPlatform[meta.platform];
          const isSelected = selectedSet.has(meta.platform);
          const scheduledLabel = isSelected
            ? formatScheduledLabel(scheduledByPlatform?.[meta.platform])
            : null;
          return (
            <div
              key={meta.platform}
              className={`aero-card flex flex-col rounded-[18px] p-3.5 transition-opacity duration-150 ${
                isSelected ? "opacity-100" : "opacity-55"
              }`}
            >
              <div className="mb-2.5 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <span
                    className={`h-2 w-2 rounded-full ${
                      isSelected ? "bg-[#565b70]" : "bg-[#b9c8d6]"
                    }`}
                  />
                  <PlatformBadge platform={meta.platform} label={meta.label} />
                </div>
                <span className="font-mono-tabular text-[11px] text-[#8c92a8]">
                  {meta.tier === "optional" ? "inbox" : `${formatted.charCount}/${formatted.maxChars}`}
                </span>
              </div>

              {scheduledLabel ? (
                <div className="mb-2 flex items-center gap-1.5 rounded-[7px] border border-[rgba(86,91,112,0.16)] bg-[#e6eaf4] px-2.5 py-1 font-mono-tabular text-[11px] text-[#404457]">
                  <CalendarClock className="h-3 w-3 shrink-0" strokeWidth={1.5} />
                  <span className="truncate">Scheduled · {scheduledLabel}</span>
                </div>
              ) : null}

              {/* 9:16 mobile frame: dark behind a video; light-tinted when empty in light mode (globals.css) */}
              <div
                data-empty={videoUrl ? undefined : ""}
                className="preview-frame relative aspect-[9/16] w-full overflow-hidden rounded-[12px] border border-[rgba(138,173,204,0.35)] bg-[#1c1f2b]"
              >
                {videoUrl ? (
                  <video
                    src={videoUrl}
                    muted
                    loop
                    playsInline
                    controls={false}
                    className="h-full w-full object-cover"
                    onMouseEnter={(e) => {
                      e.currentTarget.play().catch(() => {});
                    }}
                    onMouseLeave={(e) => {
                      e.currentTarget.pause();
                    }}
                  />
                ) : (
                  <div className="flex h-full w-full flex-col items-center justify-center px-4 text-center">
                    <div className="flex h-10 w-10 items-center justify-center rounded-full border border-white/15 bg-white/10 backdrop-blur-sm">
                      <Play
                        className="h-4 w-4 text-white/80"
                        strokeWidth={1.5}
                      />
                    </div>
                    <p className="mt-3 text-[12px] text-white/65">
                      Attach a 9:16 Reel to preview
                    </p>
                  </div>
                )}

                {showSafeZones ? (
                  <div className="pointer-events-none absolute inset-x-3 top-10 bottom-24 rounded-[6px] border border-dashed border-[#8cccf8]/80" />
                ) : null}

                <PlatformOverlay
                  platform={meta.platform}
                  handle={meta.handle}
                  formatted={formatted}
                />
              </div>

              {/* Warnings & tag count */}
              <div className="mt-2.5 flex items-center justify-between text-[11px] text-[#8c92a8]">
                <span className="font-mono-tabular">
                  {formatted.hashtags.length}{" "}
                  {formatted.hashtags.length === 1 ? "hashtag" : "hashtags"}
                </span>
                {formatted.warnings.length > 0 ? (
                  <span
                    title={formatted.warnings.join(" ")}
                    className="flex items-center gap-1 text-[#b87320]"
                  >
                    <AlertTriangle className="h-3.5 w-3.5" strokeWidth={1.5} />
                    <span>{formatted.warnings.length} note</span>
                  </span>
                ) : (
                  <span className="text-[#2b8a67]">Ready</span>
                )}
              </div>

              {formatted.warnings.length > 0 ? (
                <p className="mt-1.5 text-[11px] leading-4 text-[#b87320]">
                  {formatted.warnings[0]}
                </p>
              ) : null}
            </div>
          );
        })}
      </div>
    </section>
  );
}
