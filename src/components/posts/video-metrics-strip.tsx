"use client";

import { useEffect, useState } from "react";
import type { MetricSnapshotRow, MetricValues, Platform } from "@/lib/store/types";
import { PLATFORM_IDENTITY, PlatformBadge } from "@/components/ui/platform-badge";

type History = { latest: MetricValues | null; days: MetricSnapshotRow[] };

const fmt = new Intl.NumberFormat("en");
const SHOWN: Array<{ key: keyof MetricValues; label: string }> = [
  { key: "views", label: "views" },
  { key: "likes", label: "likes" },
  { key: "comments", label: "comments" },
  { key: "shares", label: "shares" },
  { key: "saves", label: "saves" },
];

function Sparkline({ days, color }: { days: MetricSnapshotRow[]; color: string }) {
  const values = days.map((d) => d.views).filter((v): v is number => typeof v === "number");
  if (values.length < 2) return null;
  const min = Math.min(...values);
  const span = Math.max(...values) - min || 1;
  const points = values
    .map((v, i) => `${(i / (values.length - 1)) * 80},${22 - ((v - min) / span) * 20}`)
    .join(" ");
  return (
    <svg width="80" height="24" viewBox="0 0 80 24" role="img" aria-label="Views over the last 28 days">
      <polyline points={points} fill="none" stroke={color} strokeWidth="1.5" strokeLinejoin="round" />
    </svg>
  );
}

/** Latest numbers per platform for one video, with a views trend line once there are 2+ days. */
export function VideoMetricsStrip({ videos }: { videos: Array<{ platform: Platform; remotePostId: string }> }) {
  const [history, setHistory] = useState<Partial<Record<Platform, History>>>({});
  const key = videos.map((v) => `${v.platform}:${v.remotePostId}`).join("|");

  useEffect(() => {
    let cancelled = false;
    setHistory({});
    void Promise.all(
      videos.map(async (v) => {
        const res = await fetch(
          `/api/v1/metrics/video?platform=${v.platform}&remotePostId=${encodeURIComponent(v.remotePostId)}`,
        );
        return [v.platform, res.ok ? ((await res.json()) as History) : null] as const;
      }),
    ).then((entries) => {
      if (cancelled) return;
      setHistory(Object.fromEntries(entries.filter(([, h]) => h)) as Partial<Record<Platform, History>>);
    });
    return () => {
      cancelled = true;
    };
  }, [key]);

  const withData = videos.filter((v) => history[v.platform]?.latest);
  if (withData.length === 0) return null;

  return (
    <div className="mt-4 space-y-1.5 rounded-[10px] border border-[rgba(64,68,87,0.1)] bg-white/70 px-3 py-2.5 text-[12px] text-[#404457]">
      {withData.map((v) => {
        const h = history[v.platform]!;
        return (
          <div key={v.platform} className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <PlatformBadge platform={v.platform} />
            {SHOWN.filter((m) => typeof h.latest![m.key] === "number").map((m) => (
              <span key={m.key} className="font-mono-tabular text-[#646a82]">
                {fmt.format(h.latest![m.key]!)} {m.label}
              </span>
            ))}
            <Sparkline days={h.days} color={PLATFORM_IDENTITY[v.platform].color} />
          </div>
        );
      })}
    </div>
  );
}
