"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  CalendarClock,
  Check,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Film,
  Loader2,
  RefreshCw,
  Upload,
  X,
} from "lucide-react";
import {
  formatAllPlatforms,
  PLATFORM_HASHTAG_RULES,
  type PlatformOverride,
} from "@/lib/platforms/formatter";
import { ALL_PLATFORMS, type Platform } from "@/lib/store/types";
import { PlatformBadge } from "@/components/ui/platform-badge";
import {
  buildSubmitActionLabel,
  defaultSelectedPlatforms,
  formatDurationSec,
  formatFileSizeBytes,
  formatScheduledLabel,
  localDateTimeToIso,
  parseHashtagInput,
  toDateTimeLocalValue,
} from "@/lib/ui/composer-helpers";
import type { PlatformSummary } from "@/components/shell/studio-shell";
import { PlatformPreviewStrip } from "./platform-preview-strip";

interface TargetStatusView {
  id: string;
  platform: Platform;
  status: string;
  remotePostId: string | null;
  remoteUrl: string | null;
  errorMessage: string | null;
  scheduledAt?: string | null;
}

interface PublishedPostView {
  id: string;
  status: string;
  targets: TargetStatusView[];
}

const DEFAULT_META: Record<
  Platform,
  { label: string; shortLabel: string; tier: "primary" | "optional" }
> = {
  youtube: { label: "YouTube Shorts", shortLabel: "YouTube", tier: "primary" },
  instagram: { label: "Instagram Reels", shortLabel: "Instagram", tier: "primary" },
  facebook: { label: "Facebook Reels", shortLabel: "Facebook", tier: "primary" },
  tiktok: { label: "TikTok", shortLabel: "TikTok", tier: "optional" },
};

function initialPlatformHashtags(): Record<Platform, string[]> {
  return {
    youtube: [...PLATFORM_HASHTAG_RULES.youtube.defaultTags],
    instagram: [...PLATFORM_HASHTAG_RULES.instagram.defaultTags],
    facebook: [...PLATFORM_HASHTAG_RULES.facebook.defaultTags],
    tiktok: [...PLATFORM_HASHTAG_RULES.tiktok.defaultTags],
  };
}

function defaultScheduleDateTimeLocal(): string {
  const d = new Date(Date.now() + 60 * 60 * 1000);
  d.setSeconds(0, 0);
  return toDateTimeLocalValue(d);
}

export function ReelComposer() {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [platformSummaries, setPlatformSummaries] = useState<PlatformSummary[]>([]);
  const [selectedPlatforms, setSelectedPlatforms] = useState<Platform[]>([
    "youtube",
    "instagram",
    "facebook",
  ]);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [firstComment, setFirstComment] = useState("");

  // Hashtag mode: per-platform by default with one-click option to unify
  const [hashtagMode, setHashtagMode] = useState<"per_platform" | "unified">(
    "per_platform",
  );
  const [activeHashtagPlatform, setActiveHashtagPlatform] =
    useState<Platform>("youtube");
  const [unifiedHashtags, setUnifiedHashtags] = useState<string[]>([
    "reels",
    "shorts",
  ]);
  const [hashtagsByPlatform, setHashtagsByPlatform] = useState<
    Record<Platform, string[]>
  >(initialPlatformHashtags);
  const [tagDraft, setTagDraft] = useState("");

  // Scheduler state: publish now vs schedule (per-platform or unified)
  const [scheduleEnabled, setScheduleEnabled] = useState(false);
  const [scheduleMode, setScheduleMode] = useState<"per_platform" | "unified">(
    "per_platform",
  );
  const [unifiedScheduleLocal, setUnifiedScheduleLocal] = useState<string>(
    defaultScheduleDateTimeLocal,
  );
  const [scheduleByPlatformLocal, setScheduleByPlatformLocal] = useState<
    Partial<Record<Platform, string>>
  >(() => {
    const initial = defaultScheduleDateTimeLocal();
    return {
      youtube: initial,
      instagram: initial,
      facebook: initial,
    };
  });

  const [overridesOpen, setOverridesOpen] = useState(false);
  const [overrides, setOverrides] = useState<
    Partial<Record<Platform, PlatformOverride>>
  >({});

  // Video state
  const [videoUrlInput, setVideoUrlInput] = useState("");
  const [previewObjectUrl, setPreviewObjectUrl] = useState<string | null>(null);
  const [stagedMedia, setStagedMedia] = useState<{
    id: string;
    filename: string;
    sizeBytes: number;
    durationSec: number | null;
    publicUrl: string;
  } | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);

  // Preview & publish state
  const [showSafeZones, setShowSafeZones] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [activePost, setActivePost] = useState<PublishedPostView | null>(null);

  useEffect(() => {
    let active = true;
    fetch("/api/v1/platforms")
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { platforms?: PlatformSummary[] } | null) => {
        if (!active || !data?.platforms) return;
        setPlatformSummaries(data.platforms);
        setSelectedPlatforms(
          defaultSelectedPlatforms(
            data.platforms.map((p) => ({
              platform: p.platform,
              connected: p.connected,
            })),
          ),
        );
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  // Poll active post while publishing
  useEffect(() => {
    if (!activePost || activePost.status !== "publishing") return;
    const timer = setInterval(async () => {
      try {
        const res = await fetch(`/api/v1/posts/${activePost.id}`);
        if (!res.ok) return;
        const data = (await res.json()) as { post?: PublishedPostView };
        if (data.post) setActivePost(data.post);
      } catch {
        // ignore transient poll errors
      }
    }, 2500);
    return () => clearInterval(timer);
  }, [activePost]);

  const effectiveOverrides = useMemo(() => {
    const merged: Partial<Record<Platform, PlatformOverride>> = {};
    for (const platform of ALL_PLATFORMS) {
      const base = overrides[platform] ?? {};
      merged[platform] =
        hashtagMode === "per_platform"
          ? { ...base, hashtags: hashtagsByPlatform[platform] ?? [] }
          : { ...base, hashtags: undefined };
    }
    return merged;
  }, [overrides, hashtagMode, hashtagsByPlatform]);

  const effectiveHashtags = useMemo(
    () => (hashtagMode === "unified" ? unifiedHashtags : []),
    [hashtagMode, unifiedHashtags],
  );

  const effectiveScheduleByPlatformIso = useMemo(() => {
    const map: Partial<Record<Platform, string | null>> = {};
    if (!scheduleEnabled) return map;
    for (const platform of selectedPlatforms) {
      const localVal =
        scheduleMode === "unified"
          ? unifiedScheduleLocal
          : scheduleByPlatformLocal[platform] ?? "";
      map[platform] = localDateTimeToIso(localVal);
    }
    return map;
  }, [
    scheduleEnabled,
    scheduleMode,
    unifiedScheduleLocal,
    scheduleByPlatformLocal,
    selectedPlatforms,
  ]);

  const formattedByPlatform = useMemo(
    () =>
      formatAllPlatforms(ALL_PLATFORMS, {
        title,
        description,
        hashtags: effectiveHashtags,
        overrides: effectiveOverrides,
      }),
    [title, description, effectiveHashtags, effectiveOverrides],
  );

  const previewMeta = useMemo(() => {
    const map = new Map(platformSummaries.map((p) => [p.platform, p]));
    return ALL_PLATFORMS.map((platform) => {
      const s = map.get(platform);
      return {
        platform,
        label: s?.capabilities.label ?? DEFAULT_META[platform].label,
        handle: s?.account?.handle ?? "@yanustudio",
        tier: s?.capabilities.tier ?? DEFAULT_META[platform].tier,
      };
    });
  }, [platformSummaries]);

  function togglePlatform(platform: Platform) {
    setSelectedPlatforms((prev) => {
      const next = prev.includes(platform)
        ? prev.filter((p) => p !== platform)
        : [...prev, platform];
      if (!prev.includes(platform) && scheduleEnabled && !scheduleByPlatformLocal[platform]) {
        setScheduleByPlatformLocal((curr) => ({
          ...curr,
          [platform]: unifiedScheduleLocal || defaultScheduleDateTimeLocal(),
        }));
      }
      return next;
    });
  }

  function mergeTagList(prev: string[], parsed: string[]): string[] {
    const existing = new Set(prev.map((t) => t.toLowerCase()));
    const merged = [...prev];
    for (const tag of parsed) {
      if (!existing.has(tag.toLowerCase())) {
        existing.add(tag.toLowerCase());
        merged.push(tag);
      }
    }
    return merged;
  }

  function addHashtagsFromDraft() {
    if (!tagDraft.trim()) return;
    const parsed = parseHashtagInput(tagDraft);
    if (hashtagMode === "unified") {
      setUnifiedHashtags((prev) => mergeTagList(prev, parsed));
    } else {
      setHashtagsByPlatform((prev) => ({
        ...prev,
        [activeHashtagPlatform]: mergeTagList(
          prev[activeHashtagPlatform] ?? [],
          parsed,
        ),
      }));
    }
    setTagDraft("");
  }

  function removeHashtag(tag: string) {
    if (hashtagMode === "unified") {
      setUnifiedHashtags((prev) => prev.filter((t) => t !== tag));
    } else {
      setHashtagsByPlatform((prev) => ({
        ...prev,
        [activeHashtagPlatform]: (prev[activeHashtagPlatform] ?? []).filter(
          (t) => t !== tag,
        ),
      }));
    }
  }

  function copyActiveTagsToAll() {
    const sourceTags = hashtagsByPlatform[activeHashtagPlatform] ?? [];
    setHashtagsByPlatform({
      youtube: [...sourceTags],
      instagram: [...sourceTags],
      facebook: [...sourceTags],
      tiktok: [...sourceTags],
    });
  }

  function applySchedulePreset(kind: "plus1h" | "plus3h" | "tomorrow9") {
    const d = new Date();
    if (kind === "plus1h") {
      d.setHours(d.getHours() + 1, d.getMinutes(), 0, 0);
    } else if (kind === "plus3h") {
      d.setHours(d.getHours() + 3, d.getMinutes(), 0, 0);
    } else {
      d.setDate(d.getDate() + 1);
      d.setHours(9, 0, 0, 0);
    }
    const val = toDateTimeLocalValue(d);
    setUnifiedScheduleLocal(val);
    if (scheduleMode === "per_platform") {
      setScheduleByPlatformLocal((prev) => {
        const next = { ...prev };
        for (const p of selectedPlatforms) {
          next[p] = val;
        }
        return next;
      });
    }
  }

  async function handleFileSelect(file: File) {
    setUploadError(null);
    setUploading(true);
    const localUrl = URL.createObjectURL(file);
    setPreviewObjectUrl(localUrl);

    let durationSec: number | null = null;
    try {
      durationSec = await new Promise<number | null>((resolve) => {
        const video = document.createElement("video");
        video.preload = "metadata";
        video.onloadedmetadata = () => {
          resolve(Number.isFinite(video.duration) ? Math.round(video.duration) : null);
        };
        video.onerror = () => resolve(null);
        video.src = localUrl;
      });
    } catch {
      durationSec = null;
    }

    try {
      const presignRes = await fetch("/api/v1/media/presign", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          filename: file.name,
          mimeType: file.type || "video/mp4",
          sizeBytes: file.size,
        }),
      });
      if (!presignRes.ok) {
        throw new Error("Could not initialize media upload");
      }
      const presigned = (await presignRes.json()) as {
        mode: "s3" | "demo";
        storageKey: string | null;
        uploadUrl: string | null;
        publicUrl: string;
      };

      if (presigned.mode === "s3" && presigned.uploadUrl) {
        const putRes = await fetch(presigned.uploadUrl, {
          method: "PUT",
          headers: { "content-type": file.type || "video/mp4" },
          body: file,
        });
        if (!putRes.ok) {
          throw new Error(`Direct S3 upload failed (${putRes.status})`);
        }
      }

      const completeRes = await fetch("/api/v1/media/complete", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          filename: file.name,
          mimeType: file.type || "video/mp4",
          sizeBytes: file.size,
          durationSec,
          width: 1080,
          height: 1920,
          storageKey: presigned.storageKey,
          publicUrl: presigned.publicUrl,
        }),
      });
      if (!completeRes.ok) {
        throw new Error("Could not register uploaded media");
      }
      const { media } = (await completeRes.json()) as {
        media: {
          id: string;
          filename: string;
          sizeBytes: number;
          durationSec: number | null;
          publicUrl: string;
        };
      };
      setStagedMedia(media);
    } catch (err) {
      setUploadError(
        err instanceof Error ? err.message : "Media staging failed",
      );
    } finally {
      setUploading(false);
    }
  }

  async function handleSubmit(publish: boolean) {
    setSubmitError(null);
    if (!stagedMedia && !videoUrlInput.trim()) {
      setSubmitError("Upload a Reel video or provide a public HTTPS video URL.");
      return;
    }
    if (selectedPlatforms.length === 0) {
      setSubmitError("Select at least one destination platform.");
      return;
    }

    setSubmitting(true);
    try {
      const scheduledPayload =
        publish && scheduleEnabled
          ? scheduleMode === "unified"
            ? { scheduledAt: localDateTimeToIso(unifiedScheduleLocal) }
            : { scheduledByPlatform: effectiveScheduleByPlatformIso }
          : {};

      const res = await fetch("/api/v1/posts", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          mediaAssetId: stagedMedia?.id,
          videoUrl: stagedMedia ? undefined : videoUrlInput.trim(),
          title: title.trim() || undefined,
          description,
          hashtags: effectiveHashtags,
          platforms: selectedPlatforms,
          overrides: effectiveOverrides,
          ...scheduledPayload,
          publish,
          firstComment: firstComment.trim() || undefined,
        }),
      });
      const data = (await res.json()) as {
        post?: PublishedPostView;
        error?: string;
      };
      if (!res.ok || !data.post) {
        throw new Error(data.error || "Publish request failed");
      }
      setActivePost(data.post);
    } catch (err) {
      setSubmitError(
        err instanceof Error ? err.message : "Failed to submit Reel",
      );
    } finally {
      setSubmitting(false);
    }
  }

  async function handleQuickSwitchAccount(
    platform: "facebook" | "instagram",
    accountId: string,
  ) {
    const res = await fetch("/api/v1/platforms", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ platform, accountId, action: "select" }),
    });
    if (!res.ok) return;
    const refresh = await fetch("/api/v1/platforms");
    if (refresh.ok) {
      const data = (await refresh.json()) as { platforms?: PlatformSummary[] };
      if (data.platforms) setPlatformSummaries(data.platforms);
    }
  }

  async function handleRetry(platform: Platform) {
    if (!activePost) return;
    const res = await fetch(`/api/v1/posts/${activePost.id}/retry`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ platform }),
    });
    if (res.ok) {
      const data = (await res.json()) as { post?: PublishedPostView };
      if (data.post) setActivePost(data.post);
    }
  }

  const effectivePreviewUrl =
    previewObjectUrl || stagedMedia?.publicUrl || (videoUrlInput.trim() || null);

  return (
    <div className="space-y-8">
      {/* Top workspace: Composer controls + Live status rail */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left: Video + Copy + Hashtags */}
        <div className="aero-card space-y-5 rounded-[18px] p-6 lg:col-span-7">
          {/* Video upload / URL */}
          <div>
            <div className="mb-2 flex items-center justify-between">
              <label className="text-[13px] font-medium text-[#34384a]">
                Reel video (9:16)
              </label>
              {stagedMedia ? (
                <span className="font-mono-tabular text-[12px] text-[#8c92a8]">
                  {stagedMedia.filename} ·{" "}
                  {formatDurationSec(stagedMedia.durationSec)} ·{" "}
                  {formatFileSizeBytes(stagedMedia.sizeBytes)}
                </span>
              ) : null}
            </div>

            <input
              ref={fileInputRef}
              type="file"
              accept="video/mp4,video/quicktime,video/webm"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void handleFileSelect(file);
              }}
            />

            <div className="flex flex-col gap-3 sm:flex-row">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={uploading}
                className="aero-btn-secondary flex h-10 shrink-0 items-center justify-center gap-2 rounded-full px-4 text-[13px] font-medium disabled:opacity-50"
              >
                {uploading ? (
                  <Loader2 className="h-4 w-4 animate-spin text-[#565b70]" strokeWidth={1.5} />
                ) : (
                  <Upload className="h-4 w-4 text-[#565b70]" strokeWidth={1.5} />
                )}
                <span>{uploading ? "Staging video" : "Upload video"}</span>
              </button>

              <div className="relative flex-1">
                <Film
                  className="pointer-events-none absolute top-3 left-3 h-4 w-4 text-[#8c92a8]"
                  strokeWidth={1.5}
                />
                <input
                  type="url"
                  value={videoUrlInput}
                  onChange={(e) => {
                    setVideoUrlInput(e.target.value);
                    if (stagedMedia) setStagedMedia(null);
                    if (previewObjectUrl) setPreviewObjectUrl(null);
                  }}
                  placeholder="Or paste a public HTTPS video URL"
                  className="aero-input h-10 w-full rounded-full pr-4 pl-9 text-[13px]"
                />
              </div>
            </div>

            <p className="mt-2 text-[12px] text-[#8c92a8]">
              Uploaded videos stage temporarily in S3/R2 for Instagram and Facebook ingestion, then delete automatically after publish.
            </p>
            {uploadError ? (
              <p className="mt-1.5 text-[12px] text-[#d95b64]">{uploadError}</p>
            ) : null}
          </div>

          {/* Title (YouTube Shorts) */}
          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <label
                htmlFor="reel-title"
                className="text-[13px] font-medium text-[#34384a]"
              >
                Title
              </label>
              <span className="font-mono-tabular text-[12px] text-[#8c92a8]">
                {title.length}/100 · YouTube Shorts
              </span>
            </div>
            <input
              id="reel-title"
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Short, clear title for YouTube Shorts"
              className="aero-input h-10 w-full rounded-[10px] px-3 text-[14px]"
            />
          </div>

          {/* Description */}
          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <label
                htmlFor="reel-description"
                className="text-[13px] font-medium text-[#34384a]"
              >
                Description
              </label>
              <span className="font-mono-tabular text-[12px] text-[#8c92a8]">
                {description.length} chars
              </span>
            </div>
            <textarea
              id="reel-description"
              rows={4}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Write your Reel description. Inline #hashtags are deduplicated automatically."
              className="aero-input w-full resize-none rounded-[10px] p-3 text-[14px] leading-5"
            />
          </div>

          {/* First comment */}
          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <label
                htmlFor="reel-first-comment"
                className="text-[13px] font-medium text-[#34384a]"
              >
                First comment <span className="font-normal text-[#8c92a8]">(optional)</span>
              </label>
              <span
                className={`font-mono-tabular text-[12px] ${
                  firstComment.length > 2200 ? "text-[#b83c44]" : "text-[#8c92a8]"
                }`}
              >
                {firstComment.length} / 2200
              </span>
            </div>
            <textarea
              id="reel-first-comment"
              rows={2}
              maxLength={2200}
              value={firstComment}
              onChange={(e) => setFirstComment(e.target.value)}
              placeholder="Posted on every platform as soon as the video is live. Pin it from each app."
              className="aero-input w-full resize-none rounded-[10px] p-3 text-[14px] leading-5"
            />
          </div>

          {/* Hashtags (Per-platform with option to Unify) */}
          <div>
            <div className="mb-2 flex items-center justify-between gap-2">
              <label
                htmlFor="reel-hashtags"
                className="text-[13px] font-medium text-[#34384a]"
              >
                Hashtags
              </label>

              <div className="aero-well inline-flex rounded-[8px] p-0.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => setHashtagMode("per_platform")}
                  className={`rounded-[6px] px-2.5 py-1 transition-colors duration-150 ${
                    hashtagMode === "per_platform"
                      ? "bg-white font-medium text-[#34384a] shadow-xs"
                      : "text-[#8c92a8] hover:text-[#34384a]"
                  }`}
                >
                  Per platform
                </button>
                <button
                  type="button"
                  onClick={() => setHashtagMode("unified")}
                  className={`rounded-[6px] px-2.5 py-1 transition-colors duration-150 ${
                    hashtagMode === "unified"
                      ? "bg-white font-medium text-[#34384a] shadow-xs"
                      : "text-[#8c92a8] hover:text-[#34384a]"
                  }`}
                >
                  Unify
                </button>
              </div>
            </div>

            {hashtagMode === "per_platform" ? (
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap gap-1.5">
                  {ALL_PLATFORMS.map((platform) => {
                    const active = activeHashtagPlatform === platform;
                    const count = (hashtagsByPlatform[platform] ?? []).length;
                    return (
                      <button
                        key={platform}
                        type="button"
                        onClick={() => {
                          addHashtagsFromDraft();
                          setActiveHashtagPlatform(platform);
                        }}
                        className={`inline-flex h-7 items-center gap-1.5 rounded-[7px] border px-2.5 text-[12px] transition-colors duration-150 ${
                          active
                            ? "border-[rgba(86,91,112,0.26)] bg-[#e6eaf4] font-medium text-[#404457] shadow-[inset_0_1px_0_rgba(255,255,255,0.85)]"
                            : "border-[rgba(64,68,87,0.1)] bg-white/70 text-[#646a82] hover:bg-white hover:text-[#34384a]"
                        }`}
                      >
                        <span>{DEFAULT_META[platform].shortLabel}</span>
                        <span className="font-mono-tabular text-[11px] text-[#8c92a8]">
                          {count}
                        </span>
                      </button>
                    );
                  })}
                </div>
                <button
                  type="button"
                  onClick={copyActiveTagsToAll}
                  className="text-[11px] text-[#646a82] hover:text-[#404457]"
                >
                  Copy to all
                </button>
              </div>
            ) : null}

            <div className="aero-input flex flex-wrap items-center gap-1.5 rounded-[10px] p-2">
              {(hashtagMode === "unified"
                ? unifiedHashtags
                : hashtagsByPlatform[activeHashtagPlatform] ?? []
              ).map((tag) => (
                <span
                  key={tag}
                  className="inline-flex h-6 items-center gap-1 rounded-full border border-[#c3cfe8] bg-[#edf2fb] px-2.5 font-mono-tabular text-[12px] text-[#454b66]"
                >
                  <span>#{tag}</span>
                  <button
                    type="button"
                    onClick={() => removeHashtag(tag)}
                    aria-label={`Remove hashtag ${tag}`}
                    className="text-[#6998c2] hover:text-[#34384a]"
                  >
                    <X className="h-3 w-3" strokeWidth={1.5} />
                  </button>
                </span>
              ))}
              <input
                id="reel-hashtags"
                type="text"
                value={tagDraft}
                onChange={(e) => setTagDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === "," || e.key === " ") {
                    e.preventDefault();
                    addHashtagsFromDraft();
                  }
                }}
                onBlur={addHashtagsFromDraft}
                placeholder={
                  hashtagMode === "unified"
                    ? "Add shared hashtag and press Enter"
                    : `Add ${DEFAULT_META[activeHashtagPlatform].shortLabel} hashtag and press Enter`
                }
                className="h-6 min-w-[160px] flex-1 bg-transparent px-1.5 text-[13px] text-[#34384a] placeholder-[#8c92a8] focus:outline-none"
              />
            </div>

            <p className="mt-1.5 text-[11px] text-[#8c92a8]">
              {hashtagMode === "per_platform"
                ? `${DEFAULT_META[activeHashtagPlatform].label}: ${PLATFORM_HASHTAG_RULES[activeHashtagPlatform].note}`
                : "Unified tags apply to all platforms. YouTube displays the first 3 above title (max 15); Instagram allows up to 30."}
            </p>
          </div>

          {/* Collapsible per-platform overrides */}
          <div className="border-t border-[rgba(64,68,87,0.08)] pt-4">
            <button
              type="button"
              onClick={() => setOverridesOpen((v) => !v)}
              className="flex w-full items-center justify-between text-[13px] text-[#646a82] hover:text-[#34384a]"
            >
              <span>Platform overrides</span>
              {overridesOpen ? (
                <ChevronUp className="h-4 w-4" strokeWidth={1.5} />
              ) : (
                <ChevronDown className="h-4 w-4" strokeWidth={1.5} />
              )}
            </button>

            {overridesOpen ? (
              <div className="aero-well mt-3 space-y-3 rounded-[12px] p-3.5">
                <label className="flex items-center justify-between text-[13px] text-[#646a82]">
                  <span>Append #Shorts to YouTube description</span>
                  <input
                    type="checkbox"
                    checked={overrides.youtube?.appendShortsTag !== false}
                    onChange={(e) =>
                      setOverrides((prev) => ({
                        ...prev,
                        youtube: {
                          ...prev.youtube,
                          appendShortsTag: e.target.checked,
                        },
                      }))
                    }
                    className="h-4 w-4 accent-[#565b70]"
                  />
                </label>

                <div>
                  <label className="mb-1 block text-[12px] text-[#8c92a8]">
                    Instagram custom caption (optional)
                  </label>
                  <input
                    type="text"
                    value={overrides.instagram?.description ?? ""}
                    onChange={(e) =>
                      setOverrides((prev) => ({
                        ...prev,
                        instagram: {
                          ...prev.instagram,
                          description: e.target.value || undefined,
                        },
                      }))
                    }
                    placeholder="Leave blank to use main description"
                    className="aero-input h-9 w-full rounded-[8px] px-3 text-[13px]"
                  />
                </div>
              </div>
            ) : null}
          </div>
        </div>

        {/* Right: Destinations + Schedule + Actions + Live Publish Rail */}
        <div className="aero-card flex flex-col justify-between space-y-5 rounded-[18px] p-6 lg:col-span-5">
          <div className="space-y-4">
            <div>
              <h2 className="text-[15px] font-medium text-[#34384a]">
                Destinations
              </h2>
              <p className="mt-0.5 text-[13px] text-[#8c92a8]">
                YouTube, Instagram, and Facebook publish directly. TikTok is optional.
              </p>
            </div>

            <div className="space-y-2">
              {previewMeta.map((meta) => {
                const summary = platformSummaries.find(
                  (p) => p.platform === meta.platform,
                );
                const selected = selectedPlatforms.includes(meta.platform);
                const blockedIds = summary?.account?.blockedAccountIds ?? [];
                const activeExternalId = summary?.account?.accountExternalId;
                const isActiveBlocked = Boolean(
                  activeExternalId && blockedIds.includes(activeExternalId),
                );
                const eligibleBoundAccounts = (
                  summary?.account?.availableAccounts ?? []
                ).filter((a) => a.canPost && !blockedIds.includes(a.id));

                return (
                  <div
                    key={meta.platform}
                    className={`rounded-[12px] border transition-colors duration-150 ${
                      selected
                        ? "border-[rgba(86,91,112,0.26)] bg-[#eef0f7]"
                        : "border-[rgba(64,68,87,0.08)] bg-white/55"
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => togglePlatform(meta.platform)}
                      className="flex w-full items-center justify-between px-3.5 py-2.5 text-left"
                    >
                      <div className="flex items-center gap-3">
                        <span
                          className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 ${
                            selected
                              ? "border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-fg)]"
                              : "border-[var(--text-muted)] bg-transparent"
                          }`}
                        >
                          {selected ? (
                            <Check className="h-3.5 w-3.5" strokeWidth={3} />
                          ) : null}
                        </span>
                        <div>
                          <div className="flex items-center gap-2 text-[13px] font-medium text-[#34384a]">
                            <PlatformBadge platform={meta.platform} showLabel={false} solid />
                            {meta.label}
                          </div>
                          <div className="text-[12px] text-[#8c92a8]">
                            {summary?.connected
                              ? `${summary.account?.displayName} (${summary.account?.handle})`
                              : "Not connected"}
                            {meta.tier === "optional" ? " · Optional inbox draft" : ""}
                          </div>
                        </div>
                      </div>

                      <span
                        className={`h-2 w-2 rounded-full ${
                          isActiveBlocked
                            ? "bg-[#c95f6b]"
                            : summary?.connected
                              ? "bg-[#3f9c7b]"
                              : "bg-[#b9c8d6]"
                        }`}
                      />
                    </button>

                    {summary?.connected &&
                    (meta.platform === "facebook" ||
                      meta.platform === "instagram") &&
                    (eligibleBoundAccounts.length > 1 || isActiveBlocked) ? (
                      <div className="border-t border-[rgba(64,68,87,0.08)] px-3.5 py-2">
                        {isActiveBlocked ? (
                          <p className="text-[11px] text-[#b83c44]">
                            Active account is marked Never post — pick another bound account in Connections.
                          </p>
                        ) : (
                          <label className="flex items-center justify-between gap-2 text-[11px] text-[#646a82]">
                            <span>Posting to</span>
                            <select
                              value={activeExternalId ?? ""}
                              onChange={(e) =>
                                void handleQuickSwitchAccount(
                                  meta.platform as "facebook" | "instagram",
                                  e.target.value,
                                )
                              }
                              className="aero-input h-7 max-w-[210px] rounded-full px-2.5 text-[11px]"
                            >
                              {eligibleBoundAccounts.map((acc) => (
                                <option key={acc.id} value={acc.id}>
                                  {acc.displayName} ({acc.handle})
                                </option>
                              ))}
                            </select>
                          </label>
                        )}
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>

            {/* Schedule section (Separate per platform with option to unify) */}
            <div className="aero-well rounded-[14px] p-3.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <CalendarClock
                    className="h-4 w-4 text-[#565b70]"
                    strokeWidth={1.5}
                  />
                  <span className="text-[13px] font-medium text-[#34384a]">
                    Timing
                  </span>
                </div>

                <div className="inline-flex rounded-[8px] border border-[rgba(64,68,87,0.1)] bg-white/65 p-0.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setScheduleEnabled(false)}
                    className={`rounded-[6px] px-2.5 py-1 transition-colors duration-150 ${
                      !scheduleEnabled
                        ? "bg-[#e6eaf4] font-medium text-[#404457]"
                        : "text-[#8c92a8] hover:text-[#34384a]"
                    }`}
                  >
                    Publish now
                  </button>
                  <button
                    type="button"
                    onClick={() => setScheduleEnabled(true)}
                    className={`rounded-[6px] px-2.5 py-1 transition-colors duration-150 ${
                      scheduleEnabled
                        ? "bg-[#e6eaf4] font-medium text-[#404457]"
                        : "text-[#8c92a8] hover:text-[#34384a]"
                    }`}
                  >
                    Schedule
                  </button>
                </div>
              </div>

              {scheduleEnabled ? (
                <div className="mt-3 space-y-3 border-t border-[rgba(64,68,87,0.08)] pt-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="inline-flex rounded-[8px] border border-[rgba(64,68,87,0.1)] bg-white/65 p-0.5 text-[11px]">
                      <button
                        type="button"
                        onClick={() => setScheduleMode("per_platform")}
                        className={`rounded-[6px] px-2.5 py-1 transition-colors duration-150 ${
                          scheduleMode === "per_platform"
                            ? "bg-[#e6eaf4] font-medium text-[#404457]"
                            : "text-[#8c92a8] hover:text-[#34384a]"
                        }`}
                      >
                        Per platform
                      </button>
                      <button
                        type="button"
                        onClick={() => setScheduleMode("unified")}
                        className={`rounded-[6px] px-2.5 py-1 transition-colors duration-150 ${
                          scheduleMode === "unified"
                            ? "bg-[#e6eaf4] font-medium text-[#404457]"
                            : "text-[#8c92a8] hover:text-[#34384a]"
                        }`}
                      >
                        Unify time
                      </button>
                    </div>

                    <div className="flex items-center gap-1.5 text-[11px]">
                      <button
                        type="button"
                        onClick={() => applySchedulePreset("plus1h")}
                        className="rounded-[6px] border border-[rgba(64,68,87,0.1)] bg-white/80 px-2 py-0.5 text-[#646a82] hover:bg-white hover:text-[#34384a]"
                      >
                        +1h
                      </button>
                      <button
                        type="button"
                        onClick={() => applySchedulePreset("plus3h")}
                        className="rounded-[6px] border border-[rgba(64,68,87,0.1)] bg-white/80 px-2 py-0.5 text-[#646a82] hover:bg-white hover:text-[#34384a]"
                      >
                        +3h
                      </button>
                      <button
                        type="button"
                        onClick={() => applySchedulePreset("tomorrow9")}
                        className="rounded-[6px] border border-[rgba(64,68,87,0.1)] bg-white/80 px-2 py-0.5 text-[#646a82] hover:bg-white hover:text-[#34384a]"
                      >
                        Tomorrow 9am
                      </button>
                    </div>
                  </div>

                  {scheduleMode === "unified" ? (
                    <div>
                      <label
                        htmlFor="unified-schedule-time"
                        className="mb-1 block text-[11px] text-[#8c92a8]"
                      >
                        Publish all selected platforms at
                      </label>
                      <input
                        id="unified-schedule-time"
                        type="datetime-local"
                        value={unifiedScheduleLocal}
                        onChange={(e) => setUnifiedScheduleLocal(e.target.value)}
                        className="aero-input h-9 w-full rounded-[8px] px-2.5 font-mono-tabular text-[12px]"
                      />
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {selectedPlatforms.map((platform) => {
                        const val = scheduleByPlatformLocal[platform] ?? "";
                        return (
                          <div
                            key={platform}
                            className="flex items-center justify-between gap-2"
                          >
                            <span className="w-20 shrink-0 text-[12px] text-[#646a82]">
                              {DEFAULT_META[platform].shortLabel}
                            </span>
                            <input
                              type="datetime-local"
                              aria-label={`${DEFAULT_META[platform].label} schedule time`}
                              value={val}
                              onChange={(e) =>
                                setScheduleByPlatformLocal((prev) => ({
                                  ...prev,
                                  [platform]: e.target.value,
                                }))
                              }
                              className="aero-input h-8 flex-1 rounded-[7px] px-2 font-mono-tabular text-[12px]"
                            />
                            <button
                              type="button"
                              onClick={() =>
                                setScheduleByPlatformLocal((prev) => ({
                                  ...prev,
                                  [platform]: "",
                                }))
                              }
                              title="Clear to publish this platform immediately"
                              className="h-8 rounded-[7px] border border-[rgba(64,68,87,0.1)] bg-white/80 px-2 text-[11px] text-[#646a82] hover:bg-white hover:text-[#34384a]"
                            >
                              Now
                            </button>
                          </div>
                        );
                      })}
                      <p className="text-[11px] text-[#8c92a8]">
                        Leave a platform blank (or click Now) to publish it immediately while others wait.
                      </p>
                    </div>
                  )}
                </div>
              ) : null}
            </div>

            {/* Live Publish Status Rail */}
            {activePost ? (
              <div className="aero-well rounded-[14px] p-3.5">
                <div className="mb-2.5 flex items-center justify-between">
                  <span className="text-[13px] font-medium text-[#34384a]">
                    Publish status
                  </span>
                  <span className="font-mono-tabular text-[12px] text-[#646a82]">
                    {activePost.status.replace("_", " ")}
                  </span>
                </div>
                <div className="space-y-2">
                  {activePost.targets.map((t) => (
                    <div
                      key={t.id}
                      className="flex items-center justify-between rounded-[9px] border border-[rgba(64,68,87,0.08)] bg-white/85 px-3 py-2 text-[12px]"
                    >
                      <div className="flex items-center gap-2">
                        <span
                          className={`h-2 w-2 rounded-full ${
                            t.status === "published"
                              ? "bg-[#38a87e]"
                              : t.status === "inbox_draft"
                                ? "bg-[#cf8a36]"
                                : t.status === "failed"
                                  ? "bg-[#d95b64]"
                                  : "bg-[#565b70]"
                          }`}
                        />
                        <PlatformBadge platform={t.platform} showLabel={false} />
                        <span className="font-medium text-[#34384a]">
                          {DEFAULT_META[t.platform].label}
                        </span>
                        <span className="font-mono-tabular text-[#8c92a8]">
                          {t.status === "inbox_draft"
                            ? "Sent to TikTok Inbox"
                            : t.status === "scheduled" && t.scheduledAt
                              ? `scheduled · ${formatScheduledLabel(t.scheduledAt)}`
                              : t.status}
                        </span>
                      </div>

                      <div className="flex items-center gap-2">
                        {t.remoteUrl ? (
                          <a
                            href={t.remoteUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 text-[#565b70] hover:underline"
                          >
                            <span>Open</span>
                            <ExternalLink className="h-3 w-3" strokeWidth={1.5} />
                          </a>
                        ) : null}
                        {t.status === "failed" ? (
                          <button
                            type="button"
                            onClick={() => handleRetry(t.platform)}
                            className="inline-flex items-center gap-1 text-[#404457] hover:underline"
                          >
                            <RefreshCw className="h-3 w-3" strokeWidth={1.5} />
                            <span>Retry</span>
                          </button>
                        ) : null}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}
          </div>

          <div className="space-y-2.5 border-t border-[rgba(64,68,87,0.08)] pt-4">
            {submitError ? (
              <p className="text-[12px] text-[#d95b64]">{submitError}</p>
            ) : null}
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                disabled={submitting || uploading}
                onClick={() => handleSubmit(true)}
                className="aero-btn-primary flex h-10 flex-1 items-center justify-center gap-2 rounded-full px-5 text-[14px] font-medium disabled:opacity-50"
              >
                {submitting ? (
                  <Loader2 className="h-4 w-4 animate-spin" strokeWidth={1.5} />
                ) : null}
                <span>
                  {submitting
                    ? scheduleEnabled
                      ? "Scheduling"
                      : "Publishing"
                    : buildSubmitActionLabel(
                        selectedPlatforms,
                        effectiveScheduleByPlatformIso,
                      )}
                </span>
              </button>

              <button
                type="button"
                disabled={submitting || uploading}
                onClick={() => handleSubmit(false)}
                className="aero-btn-secondary h-10 rounded-full px-5 text-[13px] font-medium disabled:opacity-50"
              >
                Save draft
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Bottom workspace: 4-up 9:16 Platform Preview Strip */}
      <PlatformPreviewStrip
        videoUrl={effectivePreviewUrl}
        platforms={previewMeta}
        selectedPlatforms={selectedPlatforms}
        formattedByPlatform={formattedByPlatform}
        scheduledByPlatform={effectiveScheduleByPlatformIso}
        showSafeZones={showSafeZones}
        onToggleSafeZones={() => setShowSafeZones((v) => !v)}
      />
    </div>
  );
}
