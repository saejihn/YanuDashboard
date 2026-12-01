"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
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
  type PlatformOverride,
} from "@/lib/platforms/formatter";
import { ALL_PLATFORMS, type Platform } from "@/lib/store/types";
import {
  defaultSelectedPlatforms,
  formatDurationSec,
  formatFileSizeBytes,
  parseHashtagInput,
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
}

interface PublishedPostView {
  id: string;
  status: string;
  targets: TargetStatusView[];
}

const DEFAULT_META: Record<Platform, { label: string; tier: "primary" | "optional" }> = {
  youtube: { label: "YouTube Shorts", tier: "primary" },
  instagram: { label: "Instagram Reels", tier: "primary" },
  facebook: { label: "Facebook Reels", tier: "primary" },
  tiktok: { label: "TikTok", tier: "optional" },
};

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
  const [hashtags, setHashtags] = useState<string[]>(["reels", "shorts"]);
  const [tagDraft, setTagDraft] = useState("");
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

  const formattedByPlatform = useMemo(
    () =>
      formatAllPlatforms(ALL_PLATFORMS, {
        title,
        description,
        hashtags,
        overrides,
      }),
    [title, description, hashtags, overrides],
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
    setSelectedPlatforms((prev) =>
      prev.includes(platform)
        ? prev.filter((p) => p !== platform)
        : [...prev, platform],
    );
  }

  function addHashtagsFromDraft() {
    if (!tagDraft.trim()) return;
    const parsed = parseHashtagInput(tagDraft);
    setHashtags((prev) => {
      const existing = new Set(prev.map((t) => t.toLowerCase()));
      const merged = [...prev];
      for (const tag of parsed) {
        if (!existing.has(tag.toLowerCase())) {
          existing.add(tag.toLowerCase());
          merged.push(tag);
        }
      }
      return merged;
    });
    setTagDraft("");
  }

  function removeHashtag(tag: string) {
    setHashtags((prev) => prev.filter((t) => t !== tag));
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
      const res = await fetch("/api/v1/posts", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          mediaAssetId: stagedMedia?.id,
          videoUrl: stagedMedia ? undefined : videoUrlInput.trim(),
          title: title.trim() || undefined,
          description,
          hashtags,
          platforms: selectedPlatforms,
          overrides,
          publish,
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
        <div className="space-y-5 rounded-[16px] border border-[rgba(237,237,237,0.08)] bg-[#19191b] p-5 lg:col-span-7">
          {/* Video upload / URL */}
          <div>
            <div className="mb-2 flex items-center justify-between">
              <label className="text-[13px] font-medium text-[#ededed]">
                Reel video (9:16)
              </label>
              {stagedMedia ? (
                <span className="font-mono-tabular text-[12px] text-[#85858b]">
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
                className="flex h-10 shrink-0 items-center justify-center gap-2 rounded-[8px] border border-[rgba(237,237,237,0.1)] bg-[#232325] px-4 text-[13px] font-medium text-[#ededed] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)] transition-colors duration-150 hover:bg-[#2a2a2d] disabled:opacity-50"
              >
                {uploading ? (
                  <Loader2 className="h-4 w-4 animate-spin" strokeWidth={1.5} />
                ) : (
                  <Upload className="h-4 w-4 text-[#a1a1a6]" strokeWidth={1.5} />
                )}
                <span>{uploading ? "Staging video" : "Upload video"}</span>
              </button>

              <div className="relative flex-1">
                <Film
                  className="pointer-events-none absolute top-3 left-3 h-4 w-4 text-[#85858b]"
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
                  className="h-10 w-full rounded-[8px] border border-[rgba(237,237,237,0.08)] bg-[#232325] pr-3 pl-9 text-[13px] text-[#ededed] placeholder-[#85858b] transition-colors duration-150 focus:border-[rgba(237,237,237,0.2)]"
                />
              </div>
            </div>

            <p className="mt-2 text-[12px] text-[#85858b]">
              Uploaded videos stage temporarily in S3/R2 for Instagram and Facebook ingestion, then delete automatically after publish.
            </p>
            {uploadError ? (
              <p className="mt-1.5 text-[12px] text-[#e5484d]">{uploadError}</p>
            ) : null}
          </div>

          {/* Title (YouTube Shorts) */}
          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <label
                htmlFor="reel-title"
                className="text-[13px] font-medium text-[#ededed]"
              >
                Title
              </label>
              <span className="font-mono-tabular text-[12px] text-[#85858b]">
                {title.length}/100 · YouTube Shorts
              </span>
            </div>
            <input
              id="reel-title"
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Short, clear title for YouTube Shorts"
              className="h-10 w-full rounded-[8px] border border-[rgba(237,237,237,0.08)] bg-[#232325] px-3 text-[14px] text-[#ededed] placeholder-[#85858b] transition-colors duration-150 focus:border-[rgba(237,237,237,0.2)]"
            />
          </div>

          {/* Description */}
          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <label
                htmlFor="reel-description"
                className="text-[13px] font-medium text-[#ededed]"
              >
                Description
              </label>
              <span className="font-mono-tabular text-[12px] text-[#85858b]">
                {description.length} chars
              </span>
            </div>
            <textarea
              id="reel-description"
              rows={4}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Write your Reel description. Inline #hashtags are deduplicated automatically."
              className="w-full resize-none rounded-[8px] border border-[rgba(237,237,237,0.08)] bg-[#232325] p-3 text-[14px] leading-5 text-[#ededed] placeholder-[#85858b] transition-colors duration-150 focus:border-[rgba(237,237,237,0.2)]"
            />
          </div>

          {/* Hashtags */}
          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <label
                htmlFor="reel-hashtags"
                className="text-[13px] font-medium text-[#ededed]"
              >
                Hashtags
              </label>
              <span className="font-mono-tabular text-[12px] text-[#85858b]">
                {hashtags.length} tags
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 rounded-[8px] border border-[rgba(237,237,237,0.08)] bg-[#232325] p-2">
              {hashtags.map((tag) => (
                <span
                  key={tag}
                  className="inline-flex h-6 items-center gap-1 rounded-[5px] border border-[rgba(237,237,237,0.08)] bg-[#19191b] px-2 font-mono-tabular text-[12px] text-[#ededed]"
                >
                  <span>#{tag}</span>
                  <button
                    type="button"
                    onClick={() => removeHashtag(tag)}
                    aria-label={`Remove hashtag ${tag}`}
                    className="text-[#85858b] hover:text-[#ededed]"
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
                placeholder="Add hashtag and press Enter"
                className="h-6 min-w-[160px] flex-1 bg-transparent px-1.5 text-[13px] text-[#ededed] placeholder-[#85858b] focus:outline-none"
              />
            </div>
          </div>

          {/* Collapsible per-platform overrides */}
          <div className="border-t border-[rgba(237,237,237,0.08)] pt-4">
            <button
              type="button"
              onClick={() => setOverridesOpen((v) => !v)}
              className="flex w-full items-center justify-between text-[13px] text-[#a1a1a6] hover:text-[#ededed]"
            >
              <span>Platform overrides</span>
              {overridesOpen ? (
                <ChevronUp className="h-4 w-4" strokeWidth={1.5} />
              ) : (
                <ChevronDown className="h-4 w-4" strokeWidth={1.5} />
              )}
            </button>

            {overridesOpen ? (
              <div className="mt-3 space-y-3 rounded-[10px] border border-[rgba(237,237,237,0.08)] bg-[#141415] p-3">
                <label className="flex items-center justify-between text-[13px] text-[#a1a1a6]">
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
                    className="h-4 w-4 accent-[#e57c3a]"
                  />
                </label>

                <div>
                  <label className="mb-1 block text-[12px] text-[#85858b]">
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
                    className="h-9 w-full rounded-[8px] border border-[rgba(237,237,237,0.08)] bg-[#232325] px-3 text-[13px] text-[#ededed] placeholder-[#85858b]"
                  />
                </div>
              </div>
            ) : null}
          </div>
        </div>

        {/* Right: Destinations + Actions + Live Publish Rail */}
        <div className="flex flex-col justify-between space-y-5 rounded-[16px] border border-[rgba(237,237,237,0.08)] bg-[#19191b] p-5 lg:col-span-5">
          <div className="space-y-4">
            <div>
              <h2 className="text-[15px] font-medium text-[#ededed]">
                Destinations
              </h2>
              <p className="mt-0.5 text-[13px] text-[#85858b]">
                YouTube, Instagram, and Facebook publish directly. TikTok is optional.
              </p>
            </div>

            <div className="space-y-2">
              {previewMeta.map((meta) => {
                const summary = platformSummaries.find(
                  (p) => p.platform === meta.platform,
                );
                const selected = selectedPlatforms.includes(meta.platform);
                return (
                  <button
                    key={meta.platform}
                    type="button"
                    onClick={() => togglePlatform(meta.platform)}
                    className={`flex w-full items-center justify-between rounded-[10px] border px-3.5 py-2.5 text-left transition-colors duration-150 ${
                      selected
                        ? "border-[#e57c3a]/50 bg-[#232325]"
                        : "border-[rgba(237,237,237,0.08)] bg-[#141415] hover:bg-[#1e1e21]"
                    }`}
                  >
                    <div className="flex items-center gap-3">
                      <span
                        className={`flex h-4 w-4 items-center justify-center rounded-[4px] border ${
                          selected
                            ? "border-[#e57c3a] bg-[#e57c3a] text-[#141415]"
                            : "border-[rgba(237,237,237,0.2)] bg-transparent"
                        }`}
                      >
                        {selected ? (
                          <Check className="h-3 w-3" strokeWidth={2.5} />
                        ) : null}
                      </span>
                      <div>
                        <div className="text-[13px] font-medium text-[#ededed]">
                          {meta.label}
                        </div>
                        <div className="text-[12px] text-[#85858b]">
                          {summary?.connected
                            ? summary.account?.handle
                            : "Not connected"}
                          {meta.tier === "optional" ? " · Optional inbox draft" : ""}
                        </div>
                      </div>
                    </div>

                    <span
                      className={`h-2 w-2 rounded-full ${
                        summary?.connected ? "bg-[#4cc38a]" : "bg-[#85858b]/40"
                      }`}
                    />
                  </button>
                );
              })}
            </div>

            {/* Live Publish Status Rail (Moment 2) */}
            {activePost ? (
              <div className="rounded-[12px] border border-[rgba(237,237,237,0.08)] bg-[#141415] p-3.5">
                <div className="mb-2.5 flex items-center justify-between">
                  <span className="text-[13px] font-medium text-[#ededed]">
                    Publish status
                  </span>
                  <span className="font-mono-tabular text-[12px] text-[#a1a1a6]">
                    {activePost.status.replace("_", " ")}
                  </span>
                </div>
                <div className="space-y-2">
                  {activePost.targets.map((t) => (
                    <div
                      key={t.id}
                      className="flex items-center justify-between rounded-[8px] border border-[rgba(237,237,237,0.06)] bg-[#19191b] px-3 py-2 text-[12px]"
                    >
                      <div className="flex items-center gap-2">
                        <span
                          className={`h-2 w-2 rounded-full ${
                            t.status === "published"
                              ? "bg-[#4cc38a]"
                              : t.status === "inbox_draft"
                                ? "bg-[#e5a93a]"
                                : t.status === "failed"
                                  ? "bg-[#e5484d]"
                                  : "bg-[#e57c3a]"
                          }`}
                        />
                        <span className="font-medium text-[#ededed]">
                          {DEFAULT_META[t.platform].label}
                        </span>
                        <span className="font-mono-tabular text-[#85858b]">
                          {t.status === "inbox_draft"
                            ? "Sent to TikTok Inbox"
                            : t.status}
                        </span>
                      </div>

                      <div className="flex items-center gap-2">
                        {t.remoteUrl ? (
                          <a
                            href={t.remoteUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 text-[#a1a1a6] hover:text-[#ededed]"
                          >
                            <span>Open</span>
                            <ExternalLink className="h-3 w-3" strokeWidth={1.5} />
                          </a>
                        ) : null}
                        {t.status === "failed" ? (
                          <button
                            type="button"
                            onClick={() => handleRetry(t.platform)}
                            className="inline-flex items-center gap-1 text-[#e57c3a] hover:underline"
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

          <div className="space-y-2.5 border-t border-[rgba(237,237,237,0.08)] pt-4">
            {submitError ? (
              <p className="text-[12px] text-[#e5484d]">{submitError}</p>
            ) : null}
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                disabled={submitting || uploading}
                onClick={() => handleSubmit(true)}
                className="flex h-10 flex-1 items-center justify-center gap-2 rounded-[8px] bg-[#ededed] px-4 text-[14px] font-medium text-[#141415] transition-[background-color,transform,opacity] duration-150 hover:bg-white active:scale-[0.98] disabled:opacity-50"
              >
                {submitting ? (
                  <Loader2 className="h-4 w-4 animate-spin" strokeWidth={1.5} />
                ) : null}
                <span>
                  {submitting
                    ? "Publishing"
                    : `Publish to ${selectedPlatforms.length} ${selectedPlatforms.length === 1 ? "platform" : "platforms"}`}
                </span>
              </button>

              <button
                type="button"
                disabled={submitting || uploading}
                onClick={() => handleSubmit(false)}
                className="h-10 rounded-[8px] border border-[rgba(237,237,237,0.1)] bg-[#232325] px-4 text-[13px] font-medium text-[#ededed] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)] transition-colors duration-150 hover:bg-[#2a2a2d] disabled:opacity-50"
              >
                Save draft
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Bottom workspace: 4-up 9:16 Platform Preview Strip (Moment 1) */}
      <PlatformPreviewStrip
        videoUrl={effectivePreviewUrl}
        platforms={previewMeta}
        selectedPlatforms={selectedPlatforms}
        formattedByPlatform={formattedByPlatform}
        showSafeZones={showSafeZones}
        onToggleSafeZones={() => setShowSafeZones((v) => !v)}
      />
    </div>
  );
}
