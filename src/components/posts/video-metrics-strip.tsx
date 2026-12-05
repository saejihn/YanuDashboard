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

/** Manila calendar day → a timestamp at Manila noon, for spacing points by date. */
const dayTime = (day: string) => Date.parse(`${day}T12:00:00+08:00`);
const shortTime = (t: number) => new Date(t).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });

type Point = { t: number; views: number; label: string; estimated?: boolean };

/**
 * All-time views for one video: from the publish date (0 views) to today, spaced by date.
 * Days before daily tracking began have no data, so that stretch is dashed.
 */
function ViewsTrend({ days, color, publishedAt }: { days: MetricSnapshotRow[]; color: string; publishedAt: string | null }) {
  const daily: Point[] = days
    .filter((d): d is MetricSnapshotRow & { views: number } => typeof d.views === "number")
    .map((d) => ({ t: dayTime(d.day), views: d.views, label: shortDay(d.day) }));
  const pubT = publishedAt ? Date.parse(publishedAt) : NaN;
  const hasPublish = Number.isFinite(pubT) && daily.length > 0 && pubT < daily[0].t;
  const points: Point[] = hasPublish ? [{ t: pubT, views: 0, label: `Published ${shortTime(pubT)}`, estimated: true }, ...daily] : daily;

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
  const spanDays = Math.max(1, Math.round((last.t - first.t) / 86_400_000));
  const perDay = Math.round(gain / spanDays);
  const max = Math.max(...points.map((p) => p.views));
  const min = Math.min(...points.map((p) => p.views));
  const span = max - min || 1;
  const W = 300;
  const H = 56;
  const x = (t: number) => ((t - first.t) / (last.t - first.t || 1)) * W;
  const y = (v: number) => H - 4 - ((v - min) / span) * (H - 8);
  const coords = points.map((p) => `${x(p.t)},${y(p.views)}`);
  const measured = (hasPublish ? coords.slice(1) : coords).join(" ");
  const sign = (n: number) => (n > 0 ? "+" : "");
  const trackedFrom = hasPublish ? points[1] : null;

  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
        <span className="font-medium text-[#34384a]">Views, all time</span>
        <span className="font-mono-tabular text-[#646a82]">
          <span className={gain > 0 ? "text-[#237859]" : gain < 0 ? "text-[#b83c44]" : ""}>
            {sign(gain)}
            {fmt.format(gain)}
          </span>{" "}
          since {hasPublish ? "publishing" : first.label} · ~{fmt.format(perDay)}/day over {spanDays}{" "}
          {spanDays === 1 ? "day" : "days"}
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
            aria-label={`Views went from ${fmt.format(first.views)} (${first.label}) to ${fmt.format(last.views)} (${last.label})`}
          >
            <polygon points={`0,${H} ${coords.join(" ")} ${W},${H}`} fill={color} fillOpacity="0.12" />
            {hasPublish ? (
              <polyline
                points={coords.slice(0, 2).join(" ")}
                fill="none"
                stroke={color}
                strokeOpacity="0.6"
                strokeWidth="1.5"
                strokeDasharray="4 3"
                vectorEffect="non-scaling-stroke"
              />
            ) : null}
            {coords.length - (hasPublish ? 1 : 0) >= 2 ? (
              <polyline
                points={measured}
                fill="none"
                stroke={color}
                strokeWidth="2"
                strokeLinejoin="round"
                vectorEffect="non-scaling-stroke"
              />
            ) : null}
            {points.map((p, i) => {
              // Hover band: halfway to each neighbour.
              const left = i === 0 ? 0 : (x(points[i - 1].t) + x(p.t)) / 2;
              const right = i === points.length - 1 ? W : (x(p.t) + x(points[i + 1].t)) / 2;
              const prev = points[i - 1];
              const tip = p.estimated
                ? `${p.label}: 0 views`
                : `${p.label}: ${fmt.format(p.views)} views${prev && !prev.estimated ? ` (${sign(p.views - prev.views)}${fmt.format(p.views - prev.views)} since ${prev.label})` : ""}`;
              return (
                <rect key={`${p.t}`} x={left} y={0} width={Math.max(0, right - left)} height={H} fill="transparent">
                  <title>{tip}</title>
                </rect>
              );
            })}
          </svg>
          {/* Today's point, in HTML so it stays round when the chart stretches */}
          <span
            aria-hidden
            className="pointer-events-none absolute h-2 w-2 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-[var(--bg-card)]"
            style={{ left: "100%", top: `${(y(last.views) / H) * 100}%`, backgroundColor: color }}
          />
          <div className="mt-0.5 flex justify-between gap-2 font-mono-tabular text-[10px] text-[#8c92a8]">
            <span>{hasPublish ? `Published ${shortTime(first.t)}` : first.label}</span>
            {trackedFrom ? <span>daily data from {trackedFrom.label}</span> : null}
            <span>{last.label}</span>
          </div>
        </div>
      </div>
    </div>
  );
}

/** Latest numbers per platform for one video, with a labelled views trend once there are 2+ days. */
export function VideoMetricsStrip({
  videos,
}: {
  videos: Array<{ platform: Platform; remotePostId: string; publishedAt?: string | null }>;
}) {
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
            <ViewsTrend days={h.days} color={PLATFORM_IDENTITY[v.platform].color} publishedAt={v.publishedAt ?? null} />
          </div>
        );
      })}
    </div>
  );
}
