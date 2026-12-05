"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import {
  BarChart3,
  Calendar,
  Clapperboard,
  KeyRound,
  Link2,
  LogOut,
  MessageSquare,
  Moon,
  Sun,
  User,
} from "lucide-react";
import type { BoundAccountOption } from "@/lib/platforms/types";
import type { Platform } from "@/lib/store/types";
import { PLATFORM_IDENTITY } from "@/components/ui/platform-badge";

export interface PlatformSummary {
  platform: Platform;
  connected: boolean;
  configured: boolean;
  demoMode: boolean;
  capabilities: {
    label: string;
    tier: "primary" | "optional";
    supportsDirectPublish: boolean;
    supportsCommenting: boolean;
    publishModeNote: string;
    commentNote?: string;
  };
  account: {
    id: string;
    accountExternalId?: string;
    displayName: string;
    handle: string;
    avatarUrl?: string | null;
    status: string;
    tokenExpiresAt: string | null;
    availableAccounts?: BoundAccountOption[];
    blockedAccountIds?: string[];
  } | null;
}

const NAV_ITEMS = [
  { href: "/", label: "Compose", icon: Clapperboard },
  { href: "/posts", label: "Posts and comments", icon: MessageSquare },
  { href: "/metrics", label: "Metrics", icon: BarChart3 },
  { href: "/connections", label: "Connections", icon: Link2 },
  { href: "/connectors", label: "AI connectors", icon: KeyRound },
];

/** Must match the handle-cycle animation duration in globals.css. */
const HANDLE_CYCLE_MS = 3200;

function formatHeaderDate(): string {
  return new Date().toLocaleDateString("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
  });
}

export function StudioShell({
  title,
  subtitle,
  actions,
  children,
}: {
  title: string;
  subtitle?: string;
  actions?: ReactNode;
  children: ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const [platforms, setPlatforms] = useState<PlatformSummary[]>([]);
  const [demoMode, setDemoMode] = useState(false);
  const [todayLabel, setTodayLabel] = useState("");
  const [theme, setTheme] = useState<"light" | "dark">("light");
  const [brokenAvatars, setBrokenAvatars] = useState<string[]>([]);
  const [handleIndex, setHandleIndex] = useState(0);
  const handleCount = platforms.filter((p) => p.connected && p.account?.handle).length;
  useEffect(() => {
    if (handleCount < 2) return;
    const id = window.setInterval(() => setHandleIndex((i) => i + 1), HANDLE_CYCLE_MS);
    return () => window.clearInterval(id);
  }, [handleCount]);

  useEffect(() => {
    setTodayLabel(formatHeaderDate());
    const current = document.documentElement.getAttribute("data-theme");
    setTheme(current === "dark" ? "dark" : "light");
  }, []);

  function toggleTheme() {
    const next = theme === "dark" ? "light" : "dark";
    setTheme(next);
    document.documentElement.setAttribute("data-theme", next);
    try {
      localStorage.setItem("yanu-theme", next);
    } catch {
      // ignore storage errors
    }
  }

  useEffect(() => {
    let active = true;
    fetch("/api/v1/platforms")
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { platforms?: PlatformSummary[] } | null) => {
        if (!active || !data?.platforms) return;
        setPlatforms(data.platforms);
        setDemoMode(data.platforms.some((p) => p.demoMode));
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [pathname]);

  async function handleSignOut() {
    await fetch("/api/auth/logout", { method: "POST" });
    router.push("/login");
    router.refresh();
  }

  // Every distinct connected handle, cycled in the top strip.
  const handles = platforms
    .filter((p) => p.connected && p.account?.handle)
    .map((p) => ({ platform: p.platform, handle: p.account!.handle }))
    .filter((h, i, all) => all.findIndex((x) => x.handle === h.handle && x.platform === h.platform) === i);
  const shownHandle = handles.length ? handles[handleIndex % handles.length] : null;
  const connectedCount = platforms.filter((p) => p.connected).length;
  // YouTube first: its picture links are stable; Meta's signed links expire.
  const avatar = (["youtube", "instagram", "facebook", "tiktok"] as Platform[])
    .map((platform) => platforms.find((x) => x.platform === platform && x.connected)?.account)
    .flatMap((a) => (a?.avatarUrl && !brokenAvatars.includes(a.avatarUrl) ? [{ url: a.avatarUrl, name: a.displayName }] : []))[0];

  return (
    <div className="flex min-h-screen flex-col text-[#34384a]">
      {/* Reference-inspired slim dark slate-indigo top utility strip */}
      <div className="aero-topbar flex h-11 shrink-0 items-center justify-between gap-4 px-5 text-[11px] tracking-[0.06em]">
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex items-center gap-2 font-medium text-white" aria-live="off">
            {shownHandle ? (
              (() => {
                const { Icon, color, label } = PLATFORM_IDENTITY[shownHandle.platform];
                return (
                  <span
                    key={handleIndex}
                    title={label}
                    className={`flex min-w-0 items-center gap-2 ${handleCount > 1 ? "handle-cycle" : ""}`}
                  >
                    <Icon className="h-3.5 w-3.5 shrink-0" style={{ color }} strokeWidth={1.9} aria-hidden />
                    <span className="truncate uppercase">{shownHandle.handle}</span>
                  </span>
                );
              })()
            ) : (
              <>
                <User className="h-3.5 w-3.5 text-[#c7cde0]" strokeWidth={1.75} />
                <span className="truncate uppercase">@yanustudio</span>
              </>
            )}
          </div>
          <span className="hidden text-[#8d94ad] sm:inline">·</span>
          <span className="hidden truncate text-[#c7cde0] md:inline">
            REELS STUDIO &nbsp;|&nbsp; MULTI-PLATFORM &nbsp;//&nbsp; LUPUS FIRESTAR
          </span>
        </div>

        {/* Hairline divider + minimal indicator matching the reference */}
        <div className="hidden flex-1 items-center gap-2 px-4 lg:flex">
          <div className="h-px flex-1 bg-white/25" />
          <span className="text-[9px] text-white/75">◀</span>
        </div>

        <div className="flex shrink-0 items-center gap-3">
          <Link
            href="/connections"
            className="hidden items-center gap-1.5 text-[#d6dbe9] hover:text-white sm:inline-flex"
            title="View connected platforms"
          >
            {platforms.map((item) => (
              <span
                key={item.platform}
                title={`${item.capabilities.label}: ${item.connected ? "connected" : "not connected"}`}
                className={`h-1.5 w-1.5 rounded-full ${
                  item.connected ? "bg-[#6fd0aa]" : "bg-white/25"
                }`}
              />
            ))}
            <span className="ml-1 font-mono-tabular text-[10px] uppercase">
              {connectedCount}/{platforms.length || 4} LIVE
            </span>
          </Link>
          <span className="font-medium tracking-[0.08em] text-white uppercase">
            YANU STUDIO
          </span>
        </div>
      </div>

      {/* Main workspace: Floating vertical pill rail + airy canvas */}
      <div className="flex w-full flex-1 gap-6 px-3 pt-4 pb-28 sm:px-6 md:py-6">
        {/* Floating vertical pill sidebar rail */}
        <aside className="aero-rail fixed inset-x-3 bottom-3 z-40 flex h-16 items-center justify-around rounded-full px-2 md:sticky md:inset-x-auto md:bottom-auto md:top-6 md:h-[calc(100vh-5.5rem)] md:w-[76px] md:shrink-0 md:flex-col md:justify-between md:px-0 md:py-4">
          {/* Top circular studio emblem */}
          <Link
            href="/"
            title="YanuDashboard"
            className="hidden h-12 w-12 items-center justify-center overflow-hidden rounded-full border border-white/80 bg-[#f9fafd] text-[15px] font-semibold md:flex text-[#34384a] transition-colors duration-150 hover:bg-white"
          >
            {avatar ? (
              <img
                src={avatar.url}
                alt={avatar.name}
                referrerPolicy="no-referrer"
                className="h-full w-full object-cover"
                onError={() => setBrokenAvatars((prev) => [...prev, avatar.url])}
              />
            ) : (
              "Y"
            )}
          </Link>

          {/* Center icon navigation */}
          <nav className="flex items-center gap-1 sm:gap-2 md:flex-col md:gap-2.5">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active =
                item.href === "/"
                  ? pathname === "/"
                  : pathname.startsWith(item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  title={item.label}
                  aria-label={item.label}
                  className={`rail-btn flex h-10 w-10 items-center justify-center rounded-full sm:h-11 sm:w-11 md:h-12 md:w-12 ${
                    active
                      ? "bg-[#f9fafd] text-[#34384a]"
                      : "text-[#6d738b] hover:bg-white/50 hover:text-[#34384a]"
                  }`}
                >
                  <Icon className="h-5 w-5 md:h-[22px] md:w-[22px]" strokeWidth={1.6} />
                </Link>
              );
            })}
          </nav>

          {/* Bottom theme toggle + sign out */}
          <div className="flex items-center gap-1 sm:gap-2 md:flex-col">
            <button
              type="button"
              onClick={toggleTheme}
              title={
                theme === "dark" ? "Switch to light mode" : "Switch to dark mode"
              }
              aria-label={
                theme === "dark" ? "Switch to light mode" : "Switch to dark mode"
              }
              className="rail-btn flex h-10 w-10 items-center justify-center rounded-full text-[#6d738b] hover:bg-white/50 hover:text-[#34384a] sm:h-11 sm:w-11 md:h-12 md:w-12"
            >
              {theme === "dark" ? (
                <Sun className="h-5 w-5" strokeWidth={1.6} />
              ) : (
                <Moon className="h-5 w-5" strokeWidth={1.6} />
              )}
            </button>

            <button
              type="button"
              onClick={handleSignOut}
              title="Sign out"
              aria-label="Sign out"
              className="rail-btn flex h-10 w-10 items-center justify-center rounded-full text-[#6d738b] hover:bg-white/50 hover:text-[#34384a] sm:h-11 sm:w-11 md:h-12 md:w-12"
            >
              <LogOut className="h-5 w-5" strokeWidth={1.6} />
            </button>
          </div>
        </aside>

        {/* Main content column */}
        <div className="flex min-w-0 flex-1 flex-col">
          {/* Breadcrumb + date header matching the reference */}
          <header className="mb-4 flex flex-wrap items-end justify-between gap-3 md:mb-6 md:gap-4">
            <div>
              <div className="flex items-center gap-2 text-[14px]">
                <span className="font-normal text-[#8c92a8]">DASHBOARD</span>
                <span className="text-[#a4aac0]">/</span>
                <h1 className="font-semibold text-[#34384a] uppercase">
                  {title}
                </h1>
              </div>
              {subtitle ? (
                <p className="mt-1 text-[13px] text-[#646a82]">{subtitle}</p>
              ) : null}
            </div>

            <div className="flex items-center gap-3">
              {demoMode ? (
                <span className="inline-flex items-center gap-2 rounded-full bg-[#f9fafd] px-3 py-1 text-[12px] text-[#646a82]">
                  <span className="h-1.5 w-1.5 rounded-full bg-[#565b70]" />
                  <span>Demo mode</span>
                </span>
              ) : null}
              {todayLabel ? (
                <div className="inline-flex items-center gap-2 text-[12px] text-[#646a82]">
                  <Calendar className="h-4 w-4 text-[#8c92a8]" strokeWidth={1.5} />
                  <span>{todayLabel}</span>
                </div>
              ) : null}
              {actions ? <div className="flex items-center gap-2">{actions}</div> : null}
            </div>
          </header>

          <main key={pathname} className="studio-enter flex-1">{children}</main>
        </div>
      </div>
    </div>
  );
}
