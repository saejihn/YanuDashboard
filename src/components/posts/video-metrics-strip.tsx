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

const shortDay = (day: string) =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

/** Daily views for one video: gain over the period, per-day average, and a labelled chart with per-day hover. */
function ViewsTrend({ days, color }: { days: MetricSnapshotRow[]; color: string }) {
  const points = days.filter((d): d is MetricSnapshotRow & { views: number } => typeof d.views === "number");
  if (points.length === 0) return null;
  if (points.length === 1) {
    return (
      <p className="text-[11px] text-[#8c92a8]">
        Views trend starts after the next daily snapshot (numbers are saved once per day).
      </p>
    );
  }

  const first = points[0];
  const last = points[points.length - 1];
  const gain = last.views - first.views;
  const pct = first.views > 0 ? Math.round((gain / first.views) * 100) : null;
  const perDay = Math.round(gain / (points.length - 1));
  const min = Math.min(...points.map((p) => p.views));
  const max = Math.max(...points.map((p) => p.views));
  const span = max - min || 1;
  const W = 300;
  const H = 56;
  const x = (i: number) => (i / (points.length - 1)) * W;
  const y = (v: number) => H - 4 - ((v - min) / span) * (H - 8);
  const line = points.map((p, i) => `${x(i)},${y(p.views)}`).join(" ");
  const sign = (n: number) => (n > 0 ? "+" : "");

  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
        <span className="font-medium text-[#34384a]">Views, last {points.length} days</span>
        <span className="font-mono-tabular text-[#646a82]">
          <span className={gain > 0 ? "text-[#237859]" : gain < 0 ? "text-[#b83c44]" : ""}>
            {sign(gain)}
            {fmt.format(gain)}
            {pct !== null ? ` (${sign(pct)}${pct}%)` : ""}
          </span>{" "}
          since {shortDay(first.day)} · ~{fmt.format(perDay)}/day
        </span>
      </div>
      <div className="flex gap-2">
        <div className="flex flex-col justify-between py-0.5 text-right font-mono-tabular text-[10px] text-[#8c92a8]">
          <span>{fmt.format(max)}</span>
          <span>{fmt.format(min)}</span>
        </div>
        <div className="relative min-w-0 flex-1">
          <svg
            viewBox={`0 0 ${W} ${H}`}
            preserveAspectRatio="none"
            className="block h-14 w-full"
            role="img"
            aria-label={`Views went from ${fmt.format(first.views)} on ${shortDay(first.day)} to ${fmt.format(last.views)} on ${shortDay(last.day)}`}
          >
            <polygon points={`0,${H} ${line} ${W},${H}`} fill={color} fillOpacity="0.12" />
            <polyline
              points={line}
              fill="none"
              stroke={color}
              strokeWidth="2"
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
            />
            {points.map((p, i) => {
              const prev = points[i - 1];
              const slot = W / (points.length - 1);
              return (
                <rect key={p.day} x={x(i) - slot / 2} y={0} width={slot} height={H} fill="transparent">
                  <title>
                    {`${shortDay(p.day)}: ${fmt.format(p.views)} views${prev ? ` (${sign(p.views - prev.views)}${fmt.format(p.views - prev.views)} that day)` : ""}`}
                  </title>
                </rect>
              );
            })}
          </svg>
          {/* Today's point, drawn in HTML so it stays round when the chart stretches */}
          <span
            aria-hidden
            className="pointer-events-none absolute h-2 w-2 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-[var(--bg-card)]"
            style={{ left: "100%", top: `${(y(last.views) / H) * 100}%`, backgroundColor: color }}
          />
          <div className="mt-0.5 flex justify-between font-mono-tabular text-[10px] text-[#8c92a8]">
            <span>{shortDay(first.day)}</span>
            <span>{shortDay(last.day)}</span>
          </div>
        </div>
      </div>
    </div>
  );
}

/** Latest numbers per platform for one video, with a labelled views trend once there are 2+ days. */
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
    <div className="mt-4 space-y-3 rounded-[10px] border border-[rgba(64,68,87,0.1)] bg-white/70 px-3 py-2.5 text-[12px] text-[#404457]">
      {withData.map((v) => {
        const h = history[v.platform]!;
        return (
          <div key={v.platform} className="space-y-2">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <PlatformBadge platform={v.platform} />
              {SHOWN.filter((m) => typeof h.latest![m.key] === "number").map((m) => (
                <span key={m.key} className="font-mono-tabular text-[#646a82]">
                  {fmt.format(h.latest![m.key]!)} {m.label}
                </span>
              ))}
            </div>
            <ViewsTrend days={h.days} color={PLATFORM_IDENTITY[v.platform].color} />
          </div>
        );
      })}
    </div>
  );
}
