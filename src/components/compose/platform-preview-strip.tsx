"use client";

import {
  AlertTriangle,
  Bookmark,
  Heart,
  MessageCircle,
  MoreHorizontal,
  Play,
  Share2,
  ThumbsUp,
} from "lucide-react";
import type { FormattedPlatformPost } from "@/lib/platforms/formatter";
import type { Platform } from "@/lib/store/types";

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
      <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 via-black/45 to-transparent px-3 pt-10 pb-3">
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
  showSafeZones,
  onToggleSafeZones,
}: {
  videoUrl: string | null;
  platforms: PreviewPlatformMeta[];
  selectedPlatforms: Platform[];
  formattedByPlatform: Record<Platform, FormattedPlatformPost>;
  showSafeZones: boolean;
  onToggleSafeZones: () => void;
}) {
  const selectedSet = new Set(selectedPlatforms);

  return (
    <section className="flex flex-col">
      <div className="mb-4 flex items-center justify-between">
        <div>
          <h2 className="text-[15px] font-medium text-[#ededed]">
            Platform previews
          </h2>
          <p className="mt-0.5 text-[13px] text-[#85858b]">
            9:16 vertical framing and caption formatting before publish
          </p>
        </div>

        <button
          type="button"
          onClick={onToggleSafeZones}
          className={`h-8 rounded-[8px] border px-3 text-[12px] transition-colors duration-150 ${
            showSafeZones
              ? "border-[#e57c3a]/60 bg-[#232325] text-[#ededed]"
              : "border-[rgba(237,237,237,0.08)] bg-[#19191b] text-[#a1a1a6] hover:text-[#ededed]"
          }`}
        >
          {showSafeZones ? "Safe zones on" : "Safe zones off"}
        </button>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {platforms.map((meta) => {
          const formatted = formattedByPlatform[meta.platform];
          const isSelected = selectedSet.has(meta.platform);
          return (
            <div
              key={meta.platform}
              className={`flex flex-col rounded-[16px] border bg-[#19191b] p-3 transition-opacity duration-150 ${
                isSelected
                  ? "border-[rgba(237,237,237,0.12)] opacity-100"
                  : "border-[rgba(237,237,237,0.06)] opacity-50"
              }`}
            >
              <div className="mb-2.5 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      isSelected ? "bg-[#e57c3a]" : "bg-[#85858b]/40"
                    }`}
                  />
                  <span className="text-[13px] font-medium text-[#ededed]">
                    {meta.label}
                  </span>
                </div>
                <span className="font-mono-tabular text-[11px] text-[#85858b]">
                  {meta.tier === "optional" ? "inbox" : `${formatted.charCount}/${formatted.maxChars}`}
                </span>
              </div>

              {/* 9:16 mobile frame */}
              <div className="relative aspect-[9/16] w-full overflow-hidden rounded-[10px] border border-[rgba(237,237,237,0.08)] bg-[#0f0f10]">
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
                    <div className="flex h-10 w-10 items-center justify-center rounded-full border border-[rgba(237,237,237,0.1)] bg-[#19191b]">
                      <Play
                        className="h-4 w-4 text-[#85858b]"
                        strokeWidth={1.5}
                      />
                    </div>
                    <p className="mt-3 text-[12px] text-[#85858b]">
                      Attach a 9:16 Reel to preview
                    </p>
                  </div>
                )}

                {showSafeZones ? (
                  <div className="pointer-events-none absolute inset-x-3 top-10 bottom-24 rounded-[6px] border border-dashed border-[#e57c3a]/70" />
                ) : null}

                <PlatformOverlay
                  platform={meta.platform}
                  handle={meta.handle}
                  formatted={formatted}
                />
              </div>

              {/* Warnings & tag count */}
              <div className="mt-2.5 flex items-center justify-between text-[11px] text-[#85858b]">
                <span className="font-mono-tabular">
                  {formatted.hashtags.length}{" "}
                  {formatted.hashtags.length === 1 ? "hashtag" : "hashtags"}
                </span>
                {formatted.warnings.length > 0 ? (
                  <span
                    title={formatted.warnings.join(" ")}
                    className="flex items-center gap-1 text-[#e5a93a]"
                  >
                    <AlertTriangle className="h-3.5 w-3.5" strokeWidth={1.5} />
                    <span>{formatted.warnings.length} note</span>
                  </span>
                ) : (
                  <span>Ready</span>
                )}
              </div>

              {formatted.warnings.length > 0 ? (
                <p className="mt-1.5 text-[11px] leading-4 text-[#e5a93a]">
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
