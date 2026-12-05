"use client";

import { useEffect, useState } from "react";
import { ExternalLink, Pencil, Trash2 } from "lucide-react";
import type { Platform } from "@/lib/store/types";
import { PLATFORM_IDENTITY, PlatformBadge } from "@/components/ui/platform-badge";

export interface ManagedVideo {
  platform: Platform;
  remotePostId: string;
  remoteUrl: string | null;
  title: string;
  description: string;
}

interface Caps {
  canEditTitle: boolean;
  canEditDescription: boolean;
  canDelete: boolean;
}

type Result = { platform: Platform; ok: boolean; error?: string };

/** Edit and delete for the live copies of one video. Only shows what each platform allows. */
export function VideoManagePanel({
  videos,
  onChanged,
}: {
  videos: ManagedVideo[];
  onChanged: () => void | Promise<void>;
}) {
  const [caps, setCaps] = useState<Partial<Record<Platform, Caps>>>({});
  const [mode, setMode] = useState<"idle" | "edit" | "delete">("idle");
  const [editPlatform, setEditPlatform] = useState<Platform | null>(null);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [deleteSet, setDeleteSet] = useState<Platform[]>([]);
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<Result[]>([]);

  useEffect(() => {
    void fetch("/api/v1/platforms")
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { platforms?: Array<{ platform: Platform; capabilities: Caps }> } | null) => {
        if (!data?.platforms) return;
        setCaps(Object.fromEntries(data.platforms.map((p) => [p.platform, p.capabilities])));
      });
  }, []);

  // Reset when the selected video changes.
  const key = videos.map((v) => `${v.platform}:${v.remotePostId}`).join("|");
  useEffect(() => {
    setMode("idle");
    setResults([]);
  }, [key]);

  if (videos.length === 0) return null;

  const current = videos.find((v) => v.platform === editPlatform) ?? videos[0];
  const currentCaps = caps[current.platform];
  const deletable = videos.filter((v) => caps[v.platform]?.canDelete);

  function startEdit(platform: Platform) {
    const v = videos.find((x) => x.platform === platform)!;
    setEditPlatform(platform);
    setTitle(v.title);
    setDescription(v.description);
    setResults([]);
    setMode("edit");
  }

  async function call(v: ManagedVideo, method: "PATCH" | "DELETE", body?: object): Promise<Result> {
    const res = await fetch(
      `/api/v1/videos/${v.platform}/${encodeURIComponent(v.remotePostId)}`,
      {
        method,
        headers: body ? { "content-type": "application/json" } : undefined,
        body: body ? JSON.stringify(body) : undefined,
      },
    );
    const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
    return { platform: v.platform, ok: Boolean(data.ok), error: data.error };
  }

  async function saveEdit() {
    setBusy(true);
    try {
      const patch: { title?: string; description?: string } = {};
      if (currentCaps?.canEditTitle && title.trim() !== current.title) patch.title = title.trim();
      if (currentCaps?.canEditDescription && description !== current.description) patch.description = description;
      if (Object.keys(patch).length === 0) {
        setResults([{ platform: current.platform, ok: false, error: "Nothing changed" }]);
        return;
      }
      const r = await call(current, "PATCH", patch);
      setResults([r]);
      if (r.ok) {
        setMode("idle");
        await onChanged();
      }
    } finally {
      setBusy(false);
    }
  }

  async function confirmDelete() {
    setBusy(true);
    try {
      const out: Result[] = [];
      for (const v of videos.filter((x) => deleteSet.includes(x.platform))) {
        out.push(await call(v, "DELETE"));
      }
      setResults(out);
      setMode("idle");
      if (out.some((r) => r.ok)) await onChanged();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-4 rounded-[10px] border border-[rgba(64,68,87,0.1)] bg-white/70 px-3 py-2.5 text-[12px] text-[#404457]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium text-[#34384a]">Manage video</span>
        <div className="flex flex-wrap gap-1.5">
          {videos.map((v) => (
            <button
              key={v.platform}
              type="button"
              onClick={() => startEdit(v.platform)}
              className="inline-flex items-center gap-1 rounded-[7px] border border-[rgba(64,68,87,0.1)] bg-white/80 px-2 py-0.5 text-[#646a82] hover:bg-white"
            >
              <Pencil className="h-3 w-3" strokeWidth={1.5} />
              Edit <PlatformBadge platform={v.platform} showLabel={false} />
            </button>
          ))}
          {deletable.length > 0 ? (
            <button
              type="button"
              onClick={() => {
                setDeleteSet([]);
                setResults([]);
                setMode("delete");
              }}
              className="inline-flex items-center gap-1 rounded-[7px] border border-[#f0c0c4] bg-[#fdecee] px-2 py-0.5 text-[#b83c44]"
            >
              <Trash2 className="h-3 w-3" strokeWidth={1.5} />
              Delete…
            </button>
          ) : null}
        </div>
      </div>

      {mode === "edit" ? (
        <div className="mt-3 space-y-2">
          <div className="flex items-center gap-1.5 text-[#646a82]">
            Editing on <PlatformBadge platform={current.platform} />
          </div>
          {!currentCaps?.canEditTitle && !currentCaps?.canEditDescription ? (
            <p className="text-[#9e621f]">
              Captions can only be changed in the {PLATFORM_IDENTITY[current.platform].label} app.{" "}
              {current.remoteUrl ? (
                <a
                  href={current.remoteUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-[#565b70] underline"
                >
                  Open it <ExternalLink className="h-3 w-3" strokeWidth={1.5} />
                </a>
              ) : null}
            </p>
          ) : (
            <>
              {currentCaps?.canEditTitle ? (
                <input
                  aria-label="Title"
                  value={title}
                  maxLength={100}
                  onChange={(e) => setTitle(e.target.value)}
                  className="aero-input h-9 w-full rounded-[9px] px-3 text-[13px]"
                />
              ) : null}
              {currentCaps?.canEditDescription ? (
                <textarea
                  aria-label="Description"
                  rows={3}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  className="aero-input w-full resize-none rounded-[9px] p-2.5 text-[13px] leading-5"
                />
              ) : null}
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void saveEdit()}
                  className="aero-btn-primary h-8 rounded-[9px] px-3 text-[12px] disabled:opacity-50"
                >
                  {busy ? "Saving" : "Save"}
                </button>
                <button
                  type="button"
                  onClick={() => setMode("idle")}
                  className="aero-btn-secondary h-8 rounded-[9px] px-3 text-[12px] text-[#646a82]"
                >
                  Cancel
                </button>
              </div>
            </>
          )}
        </div>
      ) : null}

      {mode === "delete" ? (
        <div
          role="dialog"
          aria-label="Delete video"
          className="mt-3 space-y-2 rounded-[9px] border border-[#f0c0c4] bg-[#fdecee] p-2.5"
        >
          <p className="text-[#b83c44]">
            Delete this video from the platforms you tick. This cannot be undone.
          </p>
          {deletable.map((v) => (
            <label key={v.platform} className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={deleteSet.includes(v.platform)}
                onChange={(e) =>
                  setDeleteSet((prev) =>
                    e.target.checked ? [...prev, v.platform] : prev.filter((p) => p !== v.platform),
                  )
                }
                className="h-4 w-4 accent-[#b4424b]"
              />
              <PlatformBadge platform={v.platform} />
            </label>
          ))}
          <div className="flex gap-2">
            <button
              type="button"
              disabled={busy || deleteSet.length === 0}
              onClick={() => void confirmDelete()}
              className="h-8 rounded-[9px] bg-[#b4424b] px-3 text-[12px] text-white disabled:opacity-50"
            >
              {busy
                ? "Deleting"
                : deleteSet.length === 0
                  ? "Choose platforms"
                  : `Delete from ${deleteSet.map((p) => PLATFORM_IDENTITY[p].label).join(", ")}`}
            </button>
            <button
              type="button"
              onClick={() => setMode("idle")}
              className="aero-btn-secondary h-8 rounded-[9px] px-3 text-[12px] text-[#646a82]"
            >
              Cancel
            </button>
          </div>
        </div>
      ) : null}

      {results.length > 0 ? (
        <ul className="mt-2 space-y-1" aria-live="polite">
          {results.map((r) => (
            <li key={r.platform} className="flex items-center gap-1.5">
              <PlatformBadge platform={r.platform} showLabel={false} />
              <span className={r.ok ? "text-[#237859]" : "text-[#b83c44]"}>
                {r.ok ? "Done" : r.error ?? "Failed"}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
