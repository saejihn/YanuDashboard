"use client";

import { Spinner } from "@/components/ui/spinner";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState, useRef } from "react";
import { ArrowDown, Loader2, RefreshCw } from "lucide-react";
import type { MetricsDashboard } from "@/lib/services/metrics";
import type { MetricValues, Platform } from "@/lib/store/types";
import { PLATFORM_IDENTITY, PlatformBadge } from "@/components/ui/platform-badge";
import { Pagination } from "@/components/ui/pagination";
import { paginate } from "@/lib/ui/pagination";
import { inPublishedRange, rangeTotals, type DateRange } from "@/lib/ui/date-range";

const PAGE_SIZE = 6;
/** Roughly how long a background platform refresh takes. */
const BACKGROUND_REFETCH_MS = 15_000;

const PLATFORMS: Platform[] = ["youtube", "facebook", "instagram"];

const PLATFORM_COLUMNS: Record<Platform, Array<{ key: keyof MetricValues; label: string }>> = {
  youtube: [
    { key: "views", label: "Views" },
    { key: "likes", label: "Likes" },
    { key: "comments", label: "Comments" },
  ],
  facebook: [
    { key: "views", label: "Views" },
    { key: "likes", label: "Likes" },
    { key: "comments", label: "Comments" },
  ],
  instagram: [
    { key: "views", label: "Views" },
    { key: "likes", label: "Likes" },
    { key: "comments", label: "Comments" },
    { key: "shares", label: "Shares" },
    { key: "saves", label: "Saves" },
    { key: "reach", label: "Reach" },
  ],
  tiktok: [],
};

const TILE_LABELS: Record<MetricsDashboard["tiles"][number]["key"], string> = {
  views: "Views",
  likes: "Likes",
  comments: "Comments",
  videosLive: "Videos live",
};

const compact = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });
const full = new Intl.NumberFormat("en");

function fmt(n: number | null | undefined): string {
  if (n === null || n === undefined) return "—";
  return n >= 10_000 ? compact.format(n) : full.format(n);
}

function change(last: number, prev: number): string {
  if (prev === 0) return last === 0 ? "no change" : "new";
  const pct = Math.round(((last - prev) / prev) * 100);
  return `${pct >= 0 ? "+" : ""}${pct}% vs previous`;
}

function platformList(platforms: Platform[]): string {
  return platforms.map((p) => PLATFORM_IDENTITY[p].label).join(" + ");
}

type Row = MetricsDashboard["rows"][number];
type Tab = "all" | Platform;

export function MetricsDashboardView() {
  const router = useRouter();
  const [data, setData] = useState<MetricsDashboard | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<Tab>("all");
  const [sortBy, setSortByState] = useState<string>("total");
  const [pageNum, setPageNum] = useState(1);
  const [range, setRangeState] = useState<DateRange>({ preset: "all" });
  const setRange = (next: DateRange) => {
    setRangeState(next);
    setPageNum(1);
  };
  // A new sort or tab starts from the first page.
  const setSortBy = (key: string) => {
    setSortByState(key);
    setPageNum(1);
  };

  const refetchTimer = useRef<number | null>(null);
  const load = useCallback(async (force = false, quiet = false) => {
    if (!quiet) setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/v1/metrics${force ? "?force=1" : ""}`);
      const json = (await res.json()) as MetricsDashboard & { error?: string; refreshing?: boolean };
      if (!res.ok) throw new Error(json.error ?? "Could not load metrics");
      setData(json);
      // The server is refreshing in the background: pick up the new numbers once it is done.
      if (json.refreshing && !quiet) {
        if (refetchTimer.current) window.clearTimeout(refetchTimer.current);
        refetchTimer.current = window.setTimeout(() => void load(false, true), BACKGROUND_REFETCH_MS);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load metrics");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    return () => {
      if (refetchTimer.current) window.clearTimeout(refetchTimer.current);
    };
  }, [load]);

  const platformsShown = useMemo(() => {
    const present = new Set<Platform>();
    for (const r of data?.rows ?? []) for (const p of Object.keys(r.perPlatform)) present.add(p as Platform);
    for (const t of data?.tiles ?? []) for (const p of t.platforms) present.add(p);
    const list = PLATFORMS.filter((p) => present.has(p));
    return list.length > 0 ? list : PLATFORMS;
  }, [data]);

  const rows = useMemo(() => {
    const all = data?.rows ?? [];
    const visible = (tab === "all" ? all : all.filter((r) => r.perPlatform[tab])).filter((r) =>
      inPublishedRange(r.publishedAt, range),
    );
    const value = (r: Row): number => {
      if (sortBy === "total") return r.totalViews ?? -1;
      const [platform, key] = sortBy.split(".") as [Platform, keyof MetricValues | undefined];
      const cell = r.perPlatform[platform];
      if (!cell || cell.status === "removed") return -1;
      return cell.metrics[key ?? "views"] ?? -1;
    };
    if (sortBy === "date") return [...visible].sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));
    return [...visible].sort((a, b) => value(b) - value(a));
  }, [data, tab, sortBy, range]);

  function openRow(row: Row) {
    if (row.key.startsWith("post:")) {
      router.push(`/posts?postId=${encodeURIComponent(row.key.slice(5))}`);
      return;
    }
    const [platform, cell] = Object.entries(row.perPlatform)[0] as [Platform, { remotePostId: string }];
    router.push(`/posts?platform=${platform}&remotePostId=${encodeURIComponent(cell.remotePostId)}`);
  }

  if (loading && !data) {
    return (
      <div className="aero-card flex h-40 items-center justify-center rounded-[16px]">
        <Spinner label="Loading metrics" />
      </div>
    );
  }
  if (error && !data) {
    return (
      <div className="aero-card rounded-[16px] p-5 text-[13px] text-[#b83c44]">
        {error}{" "}
        <button type="button" onClick={() => void load()} className="font-medium underline">
          Try again
        </button>
      </div>
    );
  }
  if (!data) return null;

  const activeTiles =
    tab === "all"
      ? data.tiles
      : (data.tilesByPlatform?.[tab] ?? [
          { key: "views", lifetime: null, last28: null, prev28: null, platforms: [] },
          { key: "likes", lifetime: null, last28: null, prev28: null, platforms: [] },
          { key: "comments", lifetime: null, last28: null, prev28: null, platforms: [] },
          { key: "videosLive", lifetime: 0, last28: null, prev28: null, platforms: [] },
        ]);
  // With a date range, the top numbers add up only the videos published in it.
  const ranged = range.preset === "all" ? null : rangeTotals(rows, tab);
  const shownTiles = ranged
    ? activeTiles.map((tile) => ({
        ...tile,
        lifetime: tile.key === "videosLive" ? ranged.videosLive : ranged[tile.key as "views" | "likes" | "comments"],
        last28: null,
        prev28: null,
        platforms: [],
      }))
    : activeTiles;
  const shareOfViews = ranged ? ranged.share : data.shareOfViews;
  const totalShare = shareOfViews.reduce((a, s) => a + s.views, 0);
  const paged = paginate(rows, pageNum, PAGE_SIZE);

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between gap-3">
        <p className="text-[12px] text-[#8c92a8]">
          Updated {new Date(data.generatedAt).toLocaleString()}
          {error ? <span className="ml-2 text-[#b83c44]">Refresh failed: {error}</span> : null}
        </p>
        <button
          type="button"
          disabled={loading}
          onClick={() => void load(true)}
          className="aero-btn-secondary flex h-8 items-center gap-1.5 rounded-[9px] px-3 text-[12px] text-[#646a82] disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} strokeWidth={1.5} />
          <span>Refresh</span>
        </button>
      </div>

      {data.needsReconnect.length > 0 ? (
        <div className="rounded-[10px] border border-[#efd2a8] bg-[#fef7eb] px-3 py-2 text-[12px] text-[#9e621f]">
          Reconnect {platformList(data.needsReconnect)} to see views and reach.{" "}
          <Link href="/connections" className="font-medium underline">
            Open Connections
          </Link>
        </div>
      ) : null}

      {/* Tabs */}
      <div className="flex gap-1.5 border-b border-[rgba(64,68,87,0.08)]" role="tablist">
        {(["all", ...platformsShown] as Tab[]).map((t) => {
          const active = tab === t;
          return (
            <button
              key={t}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => {
                setTab(t);
                setSortBy(t === "all" ? "total" : `${t}.views`);
              }}
              className={`-mb-px border-b-2 px-3 py-2 text-[13px] transition-colors duration-150 ${
                active ? "font-medium text-[#34384a]" : "border-transparent text-[#8c92a8] hover:text-[#646a82]"
              }`}
              style={active ? { borderColor: t === "all" ? "#565b70" : PLATFORM_IDENTITY[t].color } : undefined}
            >
              {t === "all" ? "All" : <PlatformBadge platform={t} />}
            </button>
          );
        })}
      </div>

      {/* Published-date filter: applies to the tiles, share of views and table */}
      <div className="flex flex-wrap items-center gap-2 text-[12px] text-[#646a82]">
        <span className="text-[#8c92a8]">Published</span>
        {(
          [
            ["all", "All time"],
            ["7", "Last 7 days"],
            ["30", "Last 30 days"],
            ["90", "Last 90 days"],
            ["custom", "Custom"],
          ] as const
        ).map(([preset, label]) => (
          <button
            key={preset}
            type="button"
            aria-pressed={range.preset === preset}
            onClick={() => setRange(preset === "custom" ? { preset: "custom" } : { preset })}
            className={`h-7 rounded-[8px] px-2.5 transition-colors duration-150 ${
              range.preset === preset ? "bg-[var(--accent)] text-[var(--bg-card)]" : "aero-btn-secondary"
            }`}
          >
            {label}
          </button>
        ))}
        {range.preset === "custom" ? (
          <span className="flex items-center gap-1.5">
            <input
              type="date"
              aria-label="From"
              value={range.from ?? ""}
              max={range.to}
              onChange={(e) => setRange({ ...range, from: e.target.value || undefined })}
              className="h-7 rounded-[8px] border border-[rgba(64,68,87,0.15)] bg-[var(--bg-card)] px-2 text-[12px]"
            />
            <span>to</span>
            <input
              type="date"
              aria-label="To"
              value={range.to ?? ""}
              min={range.from}
              onChange={(e) => setRange({ ...range, to: e.target.value || undefined })}
              className="h-7 rounded-[8px] border border-[rgba(64,68,87,0.15)] bg-[var(--bg-card)] px-2 text-[12px]"
            />
          </span>
        ) : null}
        <span className="ml-auto text-[#8c92a8]">
          {rows.length} {rows.length === 1 ? "video" : "videos"}
        </span>
      </div>

      {/* Summary tiles */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {shownTiles.map((tile) => {
          const partial =
            tab === "all" &&
            tile.key !== "videosLive" &&
            tile.platforms.length > 0 &&
            tile.platforms.length < platformsShown.length;
          return (
            <div key={tile.key} className="aero-card rounded-[14px] p-4">
              <div className="text-[12px] text-[#8c92a8]">
                {TILE_LABELS[tile.key]}
                {partial ? ` · ${platformList(tile.platforms)}` : ""}
              </div>
              <div className="mt-1 font-mono-tabular text-[24px] font-medium text-[#34384a]">{fmt(tile.lifetime)}</div>
              <div className="mt-1 text-[11px] text-[#8c92a8]">
                {ranged ? (
                  tile.key === "videosLive" ? "Published in this range" : "On videos published in this range"
                ) : tile.key === "videosLive" ? (
                  tab === "all" ? "Across connected platforms" : `On ${PLATFORM_IDENTITY[tab].label}`
                ) : tile.last28 !== null ? (
                  <>
                    Last 28 days: {fmt(tile.last28)}
                    {tile.prev28 !== null ? (
                      <span className={tile.last28 >= tile.prev28 ? "text-[#237859]" : "text-[#b83c44]"}>
                        {" "}
                        ({change(tile.last28, tile.prev28)})
                      </span>
                    ) : null}
                  </>
                ) : (
                  "Trends appear after a few days of data"
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Share of views (All tab only) */}
      {tab === "all" && totalShare > 0 ? (
        <div className="aero-card rounded-[14px] p-4">
          <div className="text-[12px] text-[#8c92a8]">Share of views</div>
          <div className="mt-2 flex h-2 overflow-hidden rounded-full bg-[#e6eaf4]" aria-hidden>
            {shareOfViews.map((s) => (
              <i
                key={s.platform}
                style={{ width: `${(s.views / totalShare) * 100}%`, background: PLATFORM_IDENTITY[s.platform].color }}
              />
            ))}
          </div>
          <div className="mt-2 flex flex-wrap gap-3 text-[12px] text-[#646a82]">
            {shareOfViews.map((s) => (
              <span key={s.platform} className="inline-flex items-center gap-1">
                <PlatformBadge platform={s.platform} />
                <span className="font-mono-tabular">{Math.round((s.views / totalShare) * 100)}%</span>
              </span>
            ))}
          </div>
        </div>
      ) : null}

      {/* Video table */}
      <div key={tab} className="tab-enter aero-card overflow-x-auto rounded-[14px]">
        {rows.length === 0 ? (
          <div className="p-6 text-center text-[13px] text-[#8c92a8]">
            {range.preset === "all" ? "No videos yet." : "No videos published in this date range."}
          </div>
        ) : (
          <table className="w-full text-[13px]">
            <thead>
              <tr className="border-b border-[rgba(64,68,87,0.08)] text-left text-[11px] text-[#8c92a8]">
                <SortHeader id="date" sortBy={sortBy} onSort={setSortBy} align="left">
                  Video · newest first
                </SortHeader>
                {tab === "all"
                  ? platformsShown.map((p) => (
                      <SortHeader key={p} id={p} sortBy={sortBy} onSort={setSortBy}>
                        <PlatformBadge platform={p} />
                      </SortHeader>
                    ))
                  : PLATFORM_COLUMNS[tab].map((c) => (
                      <SortHeader key={c.key} id={`${tab}.${c.key}`} sortBy={sortBy} onSort={setSortBy}>
                        {c.label}
                      </SortHeader>
                    ))}
                {tab === "all" ? (
                  <SortHeader id="total" sortBy={sortBy} onSort={setSortBy}>
                    Total views
                  </SortHeader>
                ) : null}
              </tr>
            </thead>
            <tbody>
              {paged.pageItems.map((row) => (
                <tr
                  key={row.key}
                  tabIndex={0}
                  onClick={() => openRow(row)}
                  onKeyDown={(e) => e.key === "Enter" && openRow(row)}
                  className="cursor-pointer border-b border-[rgba(64,68,87,0.05)] last:border-0 hover:bg-white/70"
                >
                  <td className="px-4 py-2.5">
                    <div className="flex items-center gap-2.5">
                      {row.thumbnailUrl ? (
                        <img src={row.thumbnailUrl} alt="" className="h-9 w-[22px] rounded-[4px] object-cover" />
                      ) : (
                        <span className="h-9 w-[22px] rounded-[4px] bg-[#e6eaf4]" />
                      )}
                      <div className="min-w-0">
                        <div className="max-w-[280px] truncate font-medium text-[#34384a]">{row.title}</div>
                        <div className="font-mono-tabular text-[11px] text-[#8c92a8]">
                          {new Date(row.publishedAt).toLocaleDateString()}
                        </div>
                      </div>
                    </div>
                  </td>
                  {tab === "all"
                    ? platformsShown.map((p) => <MetricCell key={p} row={row} platform={p} metric="views" />)
                    : PLATFORM_COLUMNS[tab].map((c) => <MetricCell key={c.key} row={row} platform={tab} metric={c.key} />)}
                  {tab === "all" ? (
                    <td className="px-4 py-2.5 text-right font-mono-tabular font-semibold text-[#34384a]">
                      {fmt(row.totalViews)}
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      <Pagination page={paged} onPage={setPageNum} label="videos" />
      <p className="text-[11px] text-[#8c92a8]">
        {range.preset === "all"
          ? "Tiles are channel-wide. Table shows your 50 most recent videos per platform."
          : "With a date range, tiles add up the videos in the table published in that range (your 50 most recent per platform)."}
      </p>
    </div>
  );
}

function SortHeader({
  id,
  sortBy,
  onSort,
  children,
  align = "right",
}: {
  id: string;
  sortBy: string;
  onSort: (id: string) => void;
  children: React.ReactNode;
  align?: "left" | "right";
}) {
  const active = sortBy === id || (sortBy === `${id}.views` && !id.includes("."));
  return (
    <th className={`px-4 py-2.5 font-medium ${align === "left" ? "text-left" : "text-right"}`} aria-sort={active ? "descending" : "none"}>
      <button type="button" onClick={() => onSort(id)} className="inline-flex items-center gap-1 hover:text-[#646a82]">
        {children}
        {active ? <ArrowDown className="h-3 w-3" strokeWidth={1.75} /> : null}
      </button>
    </th>
  );
}

function MetricCell({ row, platform, metric }: { row: Row; platform: Platform; metric: keyof MetricValues }) {
  const cell = row.perPlatform[platform];
  return (
    <td className="px-4 py-2.5 text-right font-mono-tabular text-[#404457]">
      {!cell ? (
        <span className="text-[#b9c0d0]">—</span>
      ) : cell.status === "removed" ? (
        <span className="rounded-[6px] bg-[#fdecee] px-1.5 py-0.5 text-[11px] text-[#b83c44]">Removed</span>
      ) : (
        fmt(cell.metrics[metric])
      )}
    </td>
  );
}
