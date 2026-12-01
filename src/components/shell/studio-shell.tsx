"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import {
  Clapperboard,
  KeyRound,
  Link2,
  LogOut,
  MessageSquare,
} from "lucide-react";
import type { Platform } from "@/lib/store/types";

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
    displayName: string;
    handle: string;
    status: string;
    tokenExpiresAt: string | null;
  } | null;
}

const NAV_ITEMS = [
  { href: "/", label: "Compose", icon: Clapperboard },
  { href: "/posts", label: "Posts and comments", icon: MessageSquare },
  { href: "/connections", label: "Connections", icon: Link2 },
  { href: "/connectors", label: "AI connectors", icon: KeyRound },
];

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

  return (
    <div className="flex min-h-screen bg-[#141415] text-[#ededed]">
      <aside className="flex w-[240px] shrink-0 flex-col border-r border-[rgba(237,237,237,0.08)] bg-[#0f0f10] px-4 py-5">
        <div className="flex items-center justify-between px-2">
          <Link
            href="/"
            className="flex items-center gap-2.5 text-[16px] font-medium leading-none text-[#ededed]"
          >
            <span className="h-2.5 w-2.5 rounded-[3px] bg-[#e57c3a]" />
            <span>YanuDashboard</span>
          </Link>
        </div>

        <nav className="mt-6 space-y-1">
          <div className="px-2 pb-2 text-[12px] text-[#85858b]">Studio</div>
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
                className={`flex h-9 items-center gap-2.5 rounded-[8px] px-2.5 text-[14px] transition-colors duration-150 ${
                  active
                    ? "bg-[#232325] font-medium text-[#ededed] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]"
                    : "text-[#a1a1a6] hover:bg-[#19191b] hover:text-[#ededed]"
                }`}
              >
                <Icon
                  className={`h-4 w-4 shrink-0 ${
                    active ? "text-[#ededed]" : "text-[#85858b]"
                  }`}
                  strokeWidth={1.5}
                />
                <span>{item.label}</span>
              </Link>
            );
          })}
        </nav>

        <div className="mt-6 border-t border-[rgba(237,237,237,0.08)] pt-5">
          <div className="px-2 pb-2 text-[12px] text-[#85858b]">
            Channel status
          </div>
          <div className="space-y-1">
            {platforms.map((item) => (
              <Link
                key={item.platform}
                href="/connections"
                className="flex h-8 items-center justify-between rounded-[6px] px-2 text-[13px] text-[#a1a1a6] transition-colors duration-150 hover:bg-[#19191b] hover:text-[#ededed]"
              >
                <span className="flex items-center gap-2 truncate">
                  <span
                    className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                      item.connected ? "bg-[#4cc38a]" : "bg-[#85858b]/40"
                    }`}
                  />
                  <span className="truncate">{item.capabilities.label}</span>
                </span>
                <span className="font-mono-tabular text-[11px] text-[#85858b]">
                  {item.capabilities.tier === "optional"
                    ? "opt"
                    : item.connected
                      ? "live"
                      : "off"}
                </span>
              </Link>
            ))}
          </div>
        </div>

        <div className="mt-auto space-y-2 pt-6">
          {demoMode ? (
            <div className="rounded-[8px] border border-[rgba(237,237,237,0.08)] bg-[#19191b] px-3 py-2 text-[12px] text-[#a1a1a6]">
              <div className="flex items-center gap-2 text-[#ededed]">
                <span className="h-1.5 w-1.5 rounded-full bg-[#e57c3a]" />
                <span>Demo mode active</span>
              </div>
              <p className="mt-1 text-[11px] leading-4 text-[#85858b]">
                Simulated APIs until OAuth keys are set
              </p>
            </div>
          ) : null}

          <button
            type="button"
            onClick={handleSignOut}
            className="flex h-9 w-full items-center gap-2.5 rounded-[8px] px-2.5 text-[13px] text-[#85858b] transition-colors duration-150 hover:bg-[#19191b] hover:text-[#ededed]"
          >
            <LogOut className="h-4 w-4" strokeWidth={1.5} />
            <span>Sign out</span>
          </button>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-16 shrink-0 items-center justify-between border-b border-[rgba(237,237,237,0.08)] px-8">
          <div>
            <h1 className="text-[18px] font-medium leading-tight text-[#ededed]">
              {title}
            </h1>
            {subtitle ? (
              <p className="mt-0.5 text-[13px] text-[#85858b]">{subtitle}</p>
            ) : null}
          </div>
          {actions ? <div className="flex items-center gap-2">{actions}</div> : null}
        </header>

        <main className="studio-enter mx-auto w-full max-w-[1440px] flex-1 px-8 py-6">
          {children}
        </main>
      </div>
    </div>
  );
}
