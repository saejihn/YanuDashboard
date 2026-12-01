"use client";

import { useCallback, useEffect, useState } from "react";
import { Link2, Unlink } from "lucide-react";
import type { PlatformSummary } from "@/components/shell/studio-shell";
import type { Platform } from "@/lib/store/types";

const ENV_HINTS: Record<Platform, string[]> = {
  youtube: ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"],
  instagram: ["META_APP_ID", "META_APP_SECRET"],
  facebook: ["META_APP_ID", "META_APP_SECRET"],
  tiktok: ["TIKTOK_CLIENT_KEY", "TIKTOK_CLIENT_SECRET"],
};

export function ConnectionsPanel() {
  const [platforms, setPlatforms] = useState<PlatformSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<Platform | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/v1/platforms");
      if (!res.ok) return;
      const data = (await res.json()) as { platforms: PlatformSummary[] };
      setPlatforms(data.platforms);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleDisconnect(platform: Platform) {
    setBusy(platform);
    try {
      await fetch(`/api/v1/platforms?platform=${platform}`, {
        method: "DELETE",
      });
      await load();
    } finally {
      setBusy(null);
    }
  }

  if (loading) {
    return (
      <div className="rounded-[14px] border border-[rgba(237,237,237,0.08)] bg-[#19191b] p-6 text-[13px] text-[#85858b]">
        Loading connected channels
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
      {platforms.map((item) => (
        <div
          key={item.platform}
          className="flex flex-col justify-between rounded-[16px] border border-[rgba(237,237,237,0.08)] bg-[#19191b] p-5"
        >
          <div>
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <span
                    className={`h-2 w-2 rounded-full ${
                      item.connected ? "bg-[#4cc38a]" : "bg-[#85858b]/40"
                    }`}
                  />
                  <h2 className="text-[15px] font-medium text-[#ededed]">
                    {item.capabilities.label}
                  </h2>
                </div>
                <p className="mt-1 text-[13px] text-[#85858b]">
                  {item.capabilities.publishModeNote}
                </p>
              </div>
              <span className="font-mono-tabular text-[11px] text-[#85858b]">
                {item.capabilities.tier}
              </span>
            </div>

            {item.connected && item.account ? (
              <div className="mt-4 rounded-[10px] border border-[rgba(237,237,237,0.06)] bg-[#141415] px-3.5 py-2.5 text-[13px]">
                <div className="flex items-center justify-between">
                  <span className="font-medium text-[#ededed]">
                    {item.account.displayName}
                  </span>
                  <span className="font-mono-tabular text-[12px] text-[#a1a1a6]">
                    {item.account.handle}
                  </span>
                </div>
                {item.account.tokenExpiresAt ? (
                  <div className="mt-1 font-mono-tabular text-[11px] text-[#85858b]">
                    Token refresh before{" "}
                    {new Date(item.account.tokenExpiresAt).toLocaleDateString()}
                  </div>
                ) : null}
              </div>
            ) : null}

            {!item.configured ? (
              <div className="mt-3 text-[12px] text-[#85858b]">
                Configure{" "}
                {ENV_HINTS[item.platform].map((envVar, idx) => (
                  <span key={envVar}>
                    {idx > 0 ? " and " : ""}
                    <code className="font-mono-tabular text-[#a1a1a6]">
                      {envVar}
                    </code>
                  </span>
                ))}{" "}
                in Vercel env vars for live OAuth.
              </div>
            ) : null}
          </div>

          <div className="mt-5 flex items-center gap-2 border-t border-[rgba(237,237,237,0.08)] pt-4">
            <a
              href={`/api/oauth/${item.platform}/start`}
              className="inline-flex h-9 items-center gap-2 rounded-[8px] bg-[#ededed] px-3.5 text-[13px] font-medium text-[#141415] transition-colors duration-150 hover:bg-white"
            >
              <Link2 className="h-3.5 w-3.5" strokeWidth={1.5} />
              <span>
                {item.connected ? "Reconnect" : "Connect"}
                {item.demoMode ? " (demo)" : ""}
              </span>
            </a>

            {item.connected ? (
              <button
                type="button"
                disabled={busy === item.platform}
                onClick={() => void handleDisconnect(item.platform)}
                className="inline-flex h-9 items-center gap-1.5 rounded-[8px] border border-[rgba(237,237,237,0.1)] bg-[#232325] px-3 text-[13px] text-[#a1a1a6] hover:text-[#ededed] disabled:opacity-50"
              >
                <Unlink className="h-3.5 w-3.5" strokeWidth={1.5} />
                <span>Disconnect</span>
              </button>
            ) : null}
          </div>
        </div>
      ))}
    </div>
  );
}
