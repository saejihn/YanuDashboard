"use client";

import { Spinner } from "@/components/ui/spinner";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import {
  CalendarClock,
  ExternalLink,
  Loader2,
  MessageSquare,
  RefreshCw,
  Send,
  Trash2,
} from "lucide-react";
import type { Platform } from "@/lib/store/types";
import { PlatformBadge } from "@/components/ui/platform-badge";
import { VideoManagePanel } from "./video-manage-panel";
import { Pagination } from "@/components/ui/pagination";
import { paginate } from "@/lib/ui/pagination";
import { VideoMetricsStrip } from "./video-metrics-strip";
import {
  commentPlatformFilters,
  filterCommentsByPlatform,
} from "@/lib/ui/composer-helpers";

interface PostTargetView {
  id: string;
  platform: Platform;
  remotePostId: string | null;
  remoteUrl: string | null;
  status: string;
  errorMessage: string | null;
  scheduledAt?: string | null;
  publishedAt?: string | null;
  removedAt?: string | null;
  firstCommentStatus?: "none" | "pending" | "posting" | "posted" | "failed";
  firstCommentError?: string | null;
}

interface StudioPostView {
  id: string;
  title: string;
  description: string;
  hashtags: string[];
  firstComment?: string;
  source: string;
  status: string;
  createdAt: string;
  targets: PostTargetView[];
}

interface RemotePostView {
  status?: "live" | "removed";
  removedAt?: string | null;
  platform: Platform;
  remotePostId: string;
  title: string;
  caption: string;
  remoteUrl: string;
  publishedAt: string;
}

interface CommentView {
  id: string;
  platform: Platform;
  remotePostId: string;
  authorName: string;
  text: string;
  publishedAt: string;
}

type SelectedItem =
  | { kind: "studio"; post: StudioPostView }
  | { kind: "remote"; post: RemotePostView };

const PLATFORM_LABELS: Record<Platform, string> = {
  youtube: "YouTube Shorts",
  instagram: "Instagram Reels",
  facebook: "Facebook Reels",
  tiktok: "TikTok",
};

function formatDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function PostsWorkspace() {
  const [posts, setPosts] = useState<StudioPostView[]>([]);
  const [remotePosts, setRemotePosts] = useState<RemotePostView[]>([]);
  const [includeRemote, setIncludeRemote] = useState(true);
  const [remotePage, setRemotePage] = useState(1);
  const [clearing, setClearing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<SelectedItem | null>(null);

  const [comments, setComments] = useState<CommentView[]>([]);
  const [commentNotes, setCommentNotes] = useState<Partial<Record<Platform, string>>>({});
  const [loadingComments, setLoadingComments] = useState(false);
  const [commentFilter, setCommentFilter] = useState<Platform | "all">("all");
  // Ignore comment responses for a selection the user has already moved away from.
  const commentRequestId = useRef(0);
  const detailRef = useRef<HTMLDivElement>(null);
  const selectedKey = selected
    ? selected.kind === "studio"
      ? `s:${selected.post.id}`
      : `r:${selected.post.platform}:${selected.post.remotePostId}`
    : null;
  const lastScrolledKey = useRef<string | null>(null);
  // On phones the detail stacks under the list; bring it into view when a different post is picked.
  useEffect(() => {
    if (!selectedKey || selectedKey === lastScrolledKey.current) return;
    // The automatic first pick doesn't scroll; a deep link from Metrics does.
    const q = new URLSearchParams(window.location.search);
    const userPicked = lastScrolledKey.current !== null || q.has("postId") || q.has("remotePostId");
    lastScrolledKey.current = selectedKey;
    if (userPicked && window.innerWidth < 1024) detailRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [selectedKey]);

  const [commentText, setCommentText] = useState("");
  const [commentPlatforms, setCommentPlatforms] = useState<Platform[]>([]);
  const [postingComment, setPostingComment] = useState(false);
  const [commentFeedback, setCommentFeedback] = useState<string | null>(null);
  const [publishingTarget, setPublishingTarget] = useState<string | null>(null);

  const removedCount =
    posts.filter((p) => p.status === "removed").length +
    remotePosts.filter((r) => r.status === "removed").length;

  async function handleClearRemoved() {
    if (!window.confirm(`Delete ${removedCount} removed video record(s) from the dashboard? This does not touch the platforms.`)) return;
    setClearing(true);
    try {
      await fetch("/api/v1/posts/clear-removed", { method: "POST" });
      setSelected(null);
      await loadPosts();
    } finally {
      setClearing(false);
    }
  }

  async function handleDeleteScheduled(post: StudioPostView) {
    if (!window.confirm(`Delete the scheduled post "${post.title || post.description}"? It will not be published anywhere.`)) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      const res = await fetch(`/api/v1/posts/${post.id}`, { method: "DELETE" });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        setDeleteError(data.error ?? "Could not delete the post");
        return;
      }
      setSelected(null);
      await loadPosts();
    } finally {
      setDeleting(false);
    }
  }

  async function handlePublishNow(postId: string, platform: Platform, action = "retry") {
    setPublishingTarget(`${postId}:${platform}`);
    try {
      const res = await fetch(`/api/v1/posts/${postId}/${action}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ platform }),
      });
      if (res.ok) {
        const data = (await res.json()) as { post?: StudioPostView };
        if (data.post) {
          setSelected({ kind: "studio", post: data.post });
        }
        await loadPosts();
      }
    } finally {
      setPublishingTarget(null);
    }
  }

  const loadPosts = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(
        `/api/v1/posts?include_remote=${includeRemote ? "true" : "false"}`,
      );
      if (!res.ok) return;
      const data = (await res.json()) as {
        posts: StudioPostView[];
        remotePosts: RemotePostView[];
      };
      setPosts(data.posts);
      setRemotePosts(data.remotePosts);
      setSelected((prev) => {
        // Swap in the fresh copy so edits, deletes and removals show immediately.
        if (prev?.kind === "studio") {
          const fresh = data.posts.find((p) => p.id === prev.post.id);
          return fresh ? { kind: "studio", post: fresh } : prev;
        }
        if (prev?.kind === "remote") {
          const fresh = data.remotePosts.find(
            (r) => r.platform === prev.post.platform && r.remotePostId === prev.post.remotePostId,
          );
          return fresh ? { kind: "remote", post: fresh } : prev;
        }
        // Deep link from the Metrics page: /posts?postId= or /posts?platform=&remotePostId=
        const q = new URLSearchParams(window.location.search);
        const linkedPost = data.posts.find((p) => p.id === q.get("postId"));
        if (linkedPost) return { kind: "studio", post: linkedPost };
        const linkedRemote = data.remotePosts.find(
          (r) => r.platform === q.get("platform") && r.remotePostId === q.get("remotePostId"),
        );
        if (linkedRemote) return { kind: "remote", post: linkedRemote };
        if (data.posts[0]) return { kind: "studio", post: data.posts[0] };
        if (data.remotePosts[0])
          return { kind: "remote", post: data.remotePosts[0] };
        return null;
      });
    } finally {
      setLoading(false);
    }
  }, [includeRemote]);

  useEffect(() => {
    void loadPosts();
  }, [loadPosts]);

  // Poll the selected studio post while any target (e.g. Instagram Reels container) is still publishing.
  const pollingPostId =
    selected?.kind === "studio" && selected.post.status === "publishing"
      ? selected.post.id
      : null;

  useEffect(() => {
    if (!pollingPostId) return;
    let cancelled = false;
    const poll = async () => {
      try {
        const res = await fetch(`/api/v1/posts/${pollingPostId}`);
        if (!res.ok || cancelled) return;
        const data = (await res.json()) as { post?: StudioPostView };
        if (!data.post || cancelled) return;
        const fresh = data.post;
        setPosts((prev) => prev.map((p) => (p.id === fresh.id ? fresh : p)));
        setSelected((prev) =>
          prev?.kind === "studio" && prev.post.id === fresh.id
            ? { kind: "studio", post: fresh }
            : prev,
        );
      } catch {
        // Retry on next tick
      }
    };
    const timer = setInterval(() => void poll(), 4000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [pollingPostId]);

  const loadComments = useCallback(async (item: SelectedItem | null) => {
    if (!item) {
      setComments([]);
      setCommentNotes({});
      return;
    }
    const requestId = ++commentRequestId.current;
    setCommentFilter("all");
    setLoadingComments(true);
    setCommentFeedback(null);
    try {
      const params = new URLSearchParams();
      if (item.kind === "studio") {
        params.set("postId", item.post.id);
        setCommentPlatforms(
          item.post.targets
            .filter((t) => t.remotePostId && t.platform !== "tiktok" && t.status !== "removed")
            .map((t) => t.platform),
        );
      } else {
        params.set("platform", item.post.platform);
        params.set("remotePostId", item.post.remotePostId);
        setCommentPlatforms(
          item.post.platform === "tiktok" ? [] : [item.post.platform],
        );
      }
      const res = await fetch(`/api/v1/comments?${params.toString()}`);
      if (!res.ok || requestId !== commentRequestId.current) return;
      const data = (await res.json()) as {
        comments: CommentView[];
        notes: Partial<Record<Platform, string>>;
      };
      if (requestId !== commentRequestId.current) return;
      setComments(data.comments);
      setCommentNotes(data.notes ?? {});
    } finally {
      if (requestId === commentRequestId.current) setLoadingComments(false);
    }
  }, []);

  useEffect(() => {
    void loadComments(selected);
  }, [selected, loadComments]);

  async function handlePostComment(e: FormEvent) {
    e.preventDefault();
    if (!selected || !commentText.trim()) return;
    setPostingComment(true);
    setCommentFeedback(null);
    try {
      const body =
        selected.kind === "studio"
          ? {
              postId: selected.post.id,
              platforms: commentPlatforms,
              text: commentText.trim(),
            }
          : {
              platform: selected.post.platform,
              remotePostId: selected.post.remotePostId,
              text: commentText.trim(),
            };

      const res = await fetch("/api/v1/comments", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = (await res.json()) as {
        results?: Array<{
          platform: Platform;
          supported: boolean;
          errorMessage?: string;
        }>;
        error?: string;
      };
      if (!res.ok) {
        setCommentFeedback(data.error || "Failed to post comment");
        return;
      }
      const issues = (data.results ?? []).filter(
        (r) => !r.supported || r.errorMessage,
      );
      if (issues.length > 0) {
        setCommentFeedback(
          issues.map((i) => `${PLATFORM_LABELS[i.platform]}: ${i.errorMessage}`).join(" · "),
        );
      } else {
        setCommentText("");
        setCommentFeedback("Comment posted");
      }
      await loadComments(selected);
    } finally {
      setPostingComment(false);
    }
  }

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
      {/* Left: Unified post list */}
      <div className="space-y-4 lg:col-span-5">
        <div className="flex items-center justify-between">
          <label className="flex items-center gap-2 text-[13px] text-[#646a82]">
            <input
              type="checkbox"
              checked={includeRemote}
              onChange={(e) => setIncludeRemote(e.target.checked)}
              className="h-4 w-4 accent-[#565b70]"
            />
            <span>Include live platform posts</span>
          </label>
          <div className="flex items-center gap-2">
          {removedCount > 0 ? (
            <button
              type="button"
              disabled={clearing}
              onClick={() => void handleClearRemoved()}
              className="aero-btn-secondary flex h-8 items-center rounded-[9px] px-3 text-[12px] text-[#b83c44] disabled:opacity-50"
            >
              Clear removed ({removedCount})
            </button>
          ) : null}
          <button
            type="button"
            onClick={() => void loadPosts()}
            className="aero-btn-secondary flex h-8 items-center gap-1.5 rounded-[9px] px-3 text-[12px] text-[#646a82]"
          >
            <RefreshCw className="h-3.5 w-3.5" strokeWidth={1.5} />
            <span>Refresh</span>
          </button>
          </div>
        </div>

        {loading ? (
          <div className="aero-card flex h-40 items-center justify-center rounded-[16px]">
            <Spinner label="Loading posts" />
          </div>
        ) : (
          <div className="space-y-2.5">
            {posts.map((post) => {
              const isSelected =
                selected?.kind === "studio" && selected.post.id === post.id;
              return (
                <button
                  key={post.id}
                  type="button"
                  onClick={() => {
                    setDeleteError(null);
                    setSelected({ kind: "studio", post });
                  }}
                  className={`w-full rounded-[14px] border p-4 text-left transition-colors duration-150 ${
                    isSelected
                      ? "border-[rgba(86,91,112,0.26)] bg-[#eef0f7]/90 shadow-[inset_0_1px_0_rgba(255,255,255,0.9)]"
                      : "aero-card hover:bg-white/90"
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="truncate text-[14px] font-medium text-[#34384a]">
                        {post.title || post.description || "Untitled Reel"}
                      </div>
                      <div className="mt-1 font-mono-tabular text-[12px] text-[#8c92a8]">
                        {formatDate(post.createdAt)} · {post.source}
                      </div>
                    </div>
                    <span className="shrink-0 font-mono-tabular text-[11px] text-[#646a82]">
                      {post.status.replace("_", " ")}
                    </span>
                  </div>
                  <div className="mt-3 flex flex-wrap gap-1.5">
                    {post.targets.map((t) => (
                      <span
                        key={t.id}
                        className="inline-flex items-center gap-1.5 rounded-[7px] border border-[rgba(64,68,87,0.1)] bg-white/80 px-2 py-0.5 text-[11px] text-[#646a82]"
                      >
                        <span
                          className={`h-1.5 w-1.5 rounded-full ${
                            t.status === "published"
                              ? "bg-[#38a87e]"
                              : t.status === "scheduled"
                                ? "bg-[#565b70]"
                                : t.status === "inbox_draft"
                                  ? "bg-[#cf8a36]"
                                  : t.status === "failed" || t.status === "removed"
                                    ? "bg-[#d95b64]"
                                    : "bg-[#565b70]"
                          }`}
                        />
                        <PlatformBadge platform={t.platform} showLabel={false} solid />
                        {t.status === "removed" ? (
                          <span className="text-[#b83c44]">removed</span>
                        ) : null}
                        {t.status === "scheduled" && t.scheduledAt ? (
                          <span className="font-mono-tabular text-[#8c92a8]">
                            · {formatDate(t.scheduledAt)}
                          </span>
                        ) : null}
                      </span>
                    ))}
                  </div>
                </button>
              );
            })}

            {remotePosts.length > 0 ? (
              <div className="pt-2">
                <div className="mb-2 text-[12px] text-[#8c92a8]">
                  Fetched from connected channels
                </div>
                <div className="space-y-2">
                  {paginate(remotePosts, remotePage, 10).pageItems.map((rp) => {
                    const isSelected =
                      selected?.kind === "remote" &&
                      selected.post.remotePostId === rp.remotePostId &&
                      selected.post.platform === rp.platform;
                    return (
                      <button
                        key={`${rp.platform}:${rp.remotePostId}`}
                        type="button"
                        onClick={() => setSelected({ kind: "remote", post: rp })}
                        className={`w-full rounded-[14px] border p-3.5 text-left transition-colors duration-150 ${
                          isSelected
                            ? "border-[rgba(86,91,112,0.26)] bg-[#eef0f7]/90 shadow-[inset_0_1px_0_rgba(255,255,255,0.9)]"
                            : "aero-card hover:bg-white/90"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate text-[13px] font-medium text-[#34384a]">
                            {rp.title}
                          </span>
                          <span className="shrink-0 font-mono-tabular text-[11px] text-[#8c92a8]">
                            <PlatformBadge platform={rp.platform} showLabel={false} solid />
                          </span>
                        </div>
                        <div className="mt-1 flex items-center gap-2 font-mono-tabular text-[11px] text-[#8c92a8]">
                          {formatDate(rp.publishedAt)}
                          {rp.status === "removed" ? (
                            <RemovedTag platform={rp.platform} at={rp.removedAt} />
                          ) : null}
                        </div>
                      </button>
                    );
                  })}
                </div>
                <Pagination
                  page={paginate(remotePosts, remotePage, 10)}
                  onPage={setRemotePage}
                  label="videos"
                />
              </div>
            ) : null}
          </div>
        )}
      </div>

      {/* Right: Comments inspector & composer */}
      <div ref={detailRef} className="aero-card scroll-mt-4 rounded-[18px] p-4 sm:p-5 lg:col-span-7">
        {selected ? (
          <div className="flex h-full flex-col">
            <div className="border-b border-[rgba(64,68,87,0.08)] pb-4">
              <div className="flex items-start justify-between gap-3">
                <h2 className="text-[16px] font-medium text-[#34384a]">
                  {selected.kind === "studio"
                    ? selected.post.title || selected.post.description
                    : selected.post.title}
                </h2>
                {/* Only while nothing has started publishing; the server re-checks this atomically. */}
                {selected.kind === "studio" &&
                selected.post.targets.length > 0 &&
                selected.post.targets.every((t) => t.status === "scheduled") ? (
                  <button
                    type="button"
                    disabled={deleting}
                    onClick={() => void handleDeleteScheduled(selected.post)}
                    className="aero-btn-secondary flex h-8 shrink-0 items-center gap-1.5 rounded-[9px] px-3 text-[12px] text-[#b83c44] disabled:opacity-50"
                  >
                    <Trash2 className="h-3.5 w-3.5" strokeWidth={1.5} />
                    <span>{deleting ? "Deleting" : "Delete scheduled post"}</span>
                  </button>
                ) : null}
              </div>
              {deleteError ? <p className="mt-1 text-[12px] text-[#b83c44]">{deleteError}</p> : null}
              <div className="mt-2 flex flex-wrap gap-3 text-[12px]">
                {selected.kind === "studio" ? (
                  selected.post.targets.map((t) =>
                    t.status === "removed" ? (
                      <RemovedTag key={t.id} platform={t.platform} at={t.removedAt} />
                    ) : t.remoteUrl ? (
                      <a
                        key={t.id}
                        href={t.remoteUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-[#565b70] hover:underline"
                      >
                        <PlatformBadge platform={t.platform} />
                        <ExternalLink className="h-3 w-3" strokeWidth={1.5} />
                      </a>
                    ) : t.status === "scheduled" ? (
                      <span
                        key={t.id}
                        className="inline-flex items-center gap-1.5 rounded-[7px] border border-[rgba(86,91,112,0.16)] bg-[#e6eaf4] px-2.5 py-0.5 text-[11px] text-[#404457]"
                      >
                        <CalendarClock className="h-3 w-3" strokeWidth={1.5} />
                        <span>
                          <PlatformBadge platform={t.platform} /> ·{" "}
                          {t.scheduledAt ? formatDate(t.scheduledAt) : "scheduled"}
                        </span>
                        <button
                          type="button"
                          disabled={
                            publishingTarget === `${selected.post.id}:${t.platform}`
                          }
                          onClick={() =>
                            void handlePublishNow(selected.post.id, t.platform)
                          }
                          className="ml-1 font-medium text-[#34384a] hover:underline disabled:opacity-50"
                        >
                          {publishingTarget === `${selected.post.id}:${t.platform}`
                            ? "Publishing"
                            : "Publish now"}
                        </button>
                      </span>
                    ) : null,
                  )
                ) : (
                  <a
                    href={selected.post.remoteUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-[#565b70] hover:underline"
                  >
                    <span className="inline-flex items-center gap-1">Open on <PlatformBadge platform={selected.post.platform} /></span>
                    <ExternalLink className="h-3 w-3" strokeWidth={1.5} />
                  </a>
                )}
              </div>
            </div>

            {/* Per-platform numbers for this video */}
            <VideoMetricsStrip
              videos={
                selected.kind === "studio"
                  ? selected.post.targets
                      .filter((t) => t.remotePostId && t.platform !== "tiktok")
                      .map((t) => ({
                        platform: t.platform,
                        remotePostId: t.remotePostId!,
                        publishedAt: t.publishedAt ?? selected.post.createdAt,
                      }))
                  : [
                      {
                        platform: selected.post.platform,
                        remotePostId: selected.post.remotePostId,
                        publishedAt: selected.post.publishedAt,
                      },
                    ]
              }
            />

            {/* Edit / delete the live copies */}
            <VideoManagePanel
              videos={
                selected.kind === "studio"
                  ? selected.post.targets
                      .filter((t) => t.status === "published" && t.remotePostId && t.platform !== "tiktok")
                      .map((t) => ({
                        platform: t.platform,
                        remotePostId: t.remotePostId!,
                        remoteUrl: t.remoteUrl,
                        title: selected.post.title,
                        description: selected.post.description,
                      }))
                  : selected.post.status === "removed" || selected.post.platform === "tiktok"
                    ? []
                    : [
                        {
                          platform: selected.post.platform,
                          remotePostId: selected.post.remotePostId,
                          remoteUrl: selected.post.remoteUrl,
                          title: selected.post.title,
                          description: selected.post.caption,
                        },
                      ]
              }
              onChanged={loadPosts}
            />

            {/* First comment status + pin links */}
            {selected.kind === "studio" && selected.post.firstComment ? (
              <div className="mt-4 rounded-[10px] border border-[rgba(64,68,87,0.1)] bg-white/70 px-3 py-2.5 text-[12px] text-[#404457]">
                <div className="mb-1.5 font-medium text-[#34384a]">First comment</div>
                <p className="mb-2 whitespace-pre-wrap text-[#646a82]">{selected.post.firstComment}</p>
                <ul className="space-y-1">
                  {selected.post.targets
                    .filter((t) => t.firstCommentStatus && t.firstCommentStatus !== "none")
                    .map((t) => (
                      <li key={t.id} className="flex flex-wrap items-center gap-2">
                        <PlatformBadge platform={t.platform} />
                        {t.firstCommentStatus === "posted" ? (
                          <span className="text-[#237859]">Posted</span>
                        ) : t.firstCommentStatus === "failed" ? (
                          <>
                            <span className="text-[#b83c44]" title={t.firstCommentError ?? undefined}>
                              Failed{t.firstCommentError ? `: ${t.firstCommentError}` : ""}
                            </span>
                            <button
                              type="button"
                              disabled={publishingTarget === `${selected.post.id}:${t.platform}`}
                              onClick={() => void handlePublishNow(selected.post.id, t.platform, "first-comment")}
                              className="font-medium text-[#34384a] hover:underline disabled:opacity-50"
                            >
                              Retry comment
                            </button>
                          </>
                        ) : t.status === "failed" || t.status === "removed" ? (
                          <span className="text-[#8c92a8]">Skipped (video {t.status})</span>
                        ) : t.firstCommentStatus === "posting" ? (
                          <span className="text-[#8c92a8]">Posting comment…</span>
                        ) : (
                          <span className="text-[#8c92a8]">Waiting for the video to go live</span>
                        )}
                        {t.status === "published" && t.remoteUrl ? (
                          <a
                            href={t.remoteUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 text-[#565b70] hover:underline"
                          >
                            Pin on {PLATFORM_LABELS[t.platform]}
                            <ExternalLink className="h-3 w-3" strokeWidth={1.5} />
                          </a>
                        ) : null}
                      </li>
                    ))}
                </ul>
              </div>
            ) : null}

            {/* Platform capability notes (e.g. TikTok) */}
            {Object.entries(commentNotes).map(([plat, note]) => (
              <div
                key={plat}
                className="mt-4 rounded-[10px] border border-[#efd2a8] bg-[#fef7eb] px-3 py-2 text-[12px] text-[#9e621f]"
              >
                {PLATFORM_LABELS[plat as Platform]}: {note}
              </div>
            ))}

            {/* Per-platform comment filter */}
            {(() => {
              const platforms =
                selected.kind === "studio"
                  ? selected.post.targets.filter((t) => t.remotePostId).map((t) => t.platform)
                  : [selected.post.platform];
              const filters = commentPlatformFilters(platforms);
              return filters.length > 2 ? (
                <div className="mt-4 flex flex-wrap gap-1.5 text-[12px]" role="tablist">
                  {filters.map((f) => (
                    <button
                      key={f}
                      type="button"
                      role="tab"
                      aria-selected={commentFilter === f}
                      onClick={() => setCommentFilter(f)}
                      className={`rounded-[7px] border px-2.5 py-1 transition-colors duration-150 ${
                        commentFilter === f
                          ? "border-[rgba(86,91,112,0.26)] bg-[#e6eaf4] font-medium text-[#404457]"
                          : "border-[rgba(64,68,87,0.1)] bg-white/70 text-[#646a82]"
                      }`}
                    >
                      {f === "all" ? "All" : <PlatformBadge platform={f} />}
                    </button>
                  ))}
                </div>
              ) : null;
            })()}

            {/* Comments list */}
            <div className="my-4 flex-1 space-y-2.5 overflow-y-auto">
              {loadingComments ? (
                <div className="flex h-40 items-center justify-center">
                  <Spinner label="Loading comments" />
                </div>
              ) : filterCommentsByPlatform(comments, commentFilter).length === 0 ? (
                <div className="flex h-32 flex-col items-center justify-center text-[13px] text-[#8c92a8]">
                  <MessageSquare className="mb-2 h-4 w-4" strokeWidth={1.5} />
                  <span>No comments yet on this post</span>
                </div>
              ) : (
                filterCommentsByPlatform(comments, commentFilter).map((c) => (
                  <div
                    key={`${c.platform}:${c.id}`}
                    className="aero-well rounded-[12px] px-3.5 py-2.5"
                  >
                    <div className="flex items-center justify-between text-[12px]">
                      <span className="font-medium text-[#34384a]">
                        {c.authorName}
                      </span>
                      <span className="font-mono-tabular text-[#8c92a8]">
                        <PlatformBadge platform={c.platform} /> · {formatDate(c.publishedAt)}
                      </span>
                    </div>
                    <p className="mt-1 text-[13px] leading-5 text-[#646a82]">
                      {c.text}
                    </p>
                  </div>
                ))
              )}
            </div>

            {/* Comment composer */}
            <form
              onSubmit={handlePostComment}
              className="space-y-3 border-t border-[rgba(64,68,87,0.08)] pt-4"
            >
              {selected.kind === "studio" ? (
                <div className="flex flex-wrap items-center gap-2 text-[12px]">
                  <span className="text-[#8c92a8]">Post comment to:</span>
                  {selected.post.targets
                    .filter((t) => t.remotePostId && t.status !== "removed")
                    .map((t) => {
                      const isTikTok = t.platform === "tiktok";
                      const active = commentPlatforms.includes(t.platform);
                      return (
                        <button
                          key={t.id}
                          type="button"
                          disabled={isTikTok}
                          onClick={() =>
                            setCommentPlatforms((prev) =>
                              prev.includes(t.platform)
                                ? prev.filter((p) => p !== t.platform)
                                : [...prev, t.platform],
                            )
                          }
                          className={`rounded-[7px] border px-2.5 py-1 transition-colors duration-150 ${
                            isTikTok
                              ? "cursor-not-allowed border-[rgba(138,173,204,0.2)] text-[#9ab0c4]"
                              : active
                                ? "border-[rgba(86,91,112,0.26)] bg-[#e6eaf4] font-medium text-[#404457]"
                                : "border-[rgba(64,68,87,0.1)] bg-white/70 text-[#646a82]"
                          }`}
                        >
                          <PlatformBadge platform={t.platform} />
                          {isTikTok ? " (API unsupported)" : ""}
                        </button>
                      );
                    })}
                </div>
              ) : null}

              <div className="flex gap-2">
                <input
                  type="text"
                  value={commentText}
                  onChange={(e) => setCommentText(e.target.value)}
                  placeholder="Write a comment or pinned reply"
                  className="aero-input h-10 flex-1 rounded-[10px] px-3 text-[13px]"
                />
                <button
                  type="submit"
                  disabled={
                    postingComment ||
                    !commentText.trim() ||
                    commentPlatforms.length === 0
                  }
                  className="aero-btn-primary inline-flex h-10 items-center gap-2 rounded-full px-5 text-[13px] font-medium disabled:opacity-50"
                >
                  <Send className="h-3.5 w-3.5" strokeWidth={1.5} />
                  <span>{postingComment ? "Sending" : "Comment"}</span>
                </button>
              </div>

              {commentFeedback ? (
                <p className="text-[12px] text-[#646a82]">{commentFeedback}</p>
              ) : null}
            </form>
          </div>
        ) : (
          <div className="flex h-64 items-center justify-center text-[13px] text-[#8c92a8]">
            Select a Reel to inspect and post comments
          </div>
        )}
      </div>
    </div>
  );
}

function RemovedTag({ platform, at }: { platform: Platform; at?: string | null }) {
  return (
    <span className="inline-flex items-center gap-1 rounded-[6px] bg-[#fdecee] px-1.5 py-0.5 text-[11px] text-[#b83c44]">
      Removed on {PLATFORM_LABELS[platform]}
      {at ? ` · ${formatDate(at)}` : ""}
    </span>
  );
}
