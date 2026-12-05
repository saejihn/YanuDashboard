"use client";

import { fetchPlatforms } from "@/lib/ui/platforms-client";
import { Spinner } from "@/components/ui/spinner";
import { useCallback, useEffect, useState } from "react";
import { AlertCircle, Ban, CheckCircle2, Link2, Unlink } from "lucide-react";
import type { PlatformSummary } from "@/components/shell/studio-shell";
import type { Platform } from "@/lib/store/types";
import { PlatformBadge } from "@/components/ui/platform-badge";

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
  const [switchingKey, setSwitchingKey] = useState<string | null>(null);
  const [switchError, setSwitchError] = useState<string | null>(null);
  const [oauthNotice, setOauthNotice] = useState<{
    kind: "success" | "error";
    text: string;
  } | null>(null);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const err = params.get("error");
    const connected = params.get("connected");
    if (err) {
      setOauthNotice({ kind: "error", text: `OAuth failed: ${err}` });
    } else if (connected) {
      setOauthNotice({
        kind: "success",
        text: `Connected ${connected} successfully.`,
      });
    }
  }, []);

  const load = useCallback(async (fresh = false) => {
    setLoading(true);
    try {
      const data = await fetchPlatforms<PlatformSummary>({ fresh });
      if (!data?.platforms) return;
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
      await load(true);
    } finally {
      setBusy(null);
    }
  }

  async function handleBoundAccountAction(
    platform: "facebook" | "instagram",
    accountId: string,
    action: "select" | "block" | "unblock",
  ) {
    setSwitchError(null);
    setSwitchingKey(`${platform}:${accountId}:${action}`);
    try {
      const res = await fetch("/api/v1/platforms", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ platform, accountId, action }),
      });
      if (!res.ok) {
        const data = (await res.json()) as { error?: string };
        setSwitchError(data.error || "Could not update bound account");
        return;
      }
      await load(true);
    } finally {
      setSwitchingKey(null);
    }
  }

  if (loading) {
    return (
      <div className="aero-card flex h-40 items-center justify-center rounded-[16px]">
        <Spinner label="Loading connected channels" />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {oauthNotice ? (
        <div
          className={`rounded-[12px] border px-4 py-2.5 text-[12px] ${
            oauthNotice.kind === "success"
              ? "border-[#a9dfc9] bg-[#e6f7f0] text-[#237859]"
              : "border-[#f0c0c4] bg-[#fdecee] text-[#b83c44]"
          }`}
        >
          {oauthNotice.text}
        </div>
      ) : null}

      {switchError ? (
        <div className="rounded-[12px] border border-[#f0c0c4] bg-[#fdecee] px-4 py-2.5 text-[12px] text-[#b83c44]">
          {switchError}
        </div>
      ) : null}

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
      {platforms.map((item) => (
        <div
          key={item.platform}
          className="aero-card flex flex-col justify-between rounded-[18px] p-5"
        >
          <div>
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <span
                    className={`h-2 w-2 rounded-full ${
                      item.connected ? "bg-[#38a87e]" : "bg-[#b9c8d6]"
                    }`}
                  />
                  <PlatformBadge platform={item.platform} size="md" showLabel={false} />
                  <h2 className="text-[15px] font-medium text-[#34384a]">
                    {item.capabilities.label}
                  </h2>
                </div>
                <p className="mt-1 text-[13px] text-[#8c92a8]">
                  {item.capabilities.publishModeNote}
                </p>
              </div>
              <span className="font-mono-tabular text-[11px] text-[#8c92a8]">
                {item.capabilities.tier}
              </span>
            </div>

            {item.connected && item.account ? (
              <div className="aero-well mt-4 rounded-[12px] px-3.5 py-2.5 text-[13px]">
                <div className="flex items-center justify-between">
                  <span className="font-medium text-[#34384a]">
                    {item.account.displayName}
                  </span>
                  <span className="font-mono-tabular text-[12px] text-[#646a82]">
                    {item.account.handle}
                  </span>
                </div>
                {item.account.tokenExpiresAt ? (
                  <div className="mt-1 font-mono-tabular text-[11px] text-[#8c92a8]">
                    Token refresh before{" "}
                    {new Date(item.account.tokenExpiresAt).toLocaleDateString()}
                  </div>
                ) : null}
              </div>
            ) : null}

            {/* Bound Meta accounts discovery & posting eligibility */}
            {item.connected &&
            (item.platform === "facebook" || item.platform === "instagram") &&
            item.account?.availableAccounts &&
            item.account.availableAccounts.length > 0 ? (
              <div className="aero-well mt-3 space-y-2 rounded-[12px] p-3">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="font-medium text-[#646a82]">
                    Bound Meta accounts
                  </span>
                  <span className="font-mono-tabular text-[#8c92a8]">
                    {
                      item.account.availableAccounts.filter((a) => a.canPost)
                        .length
                    }{" "}
                    of {item.account.availableAccounts.length} can post
                  </span>
                </div>

                <div className="space-y-1.5">
                  {item.account.availableAccounts.map((cand) => {
                    const blockedIds = item.account?.blockedAccountIds ?? [];
                    const isBlocked = blockedIds.includes(cand.id);
                    const isActive =
                      cand.id === item.account?.accountExternalId && !isBlocked;
                    const isBusy = switchingKey?.startsWith(
                      `${item.platform}:${cand.id}:`,
                    );
                    return (
                      <div
                        key={cand.id}
                        className={`rounded-[10px] border px-3 py-2.5 text-[12px] ${
                          isBlocked
                            ? "border-[#f0c0c4] bg-[#fdecee]/60"
                            : isActive
                              ? "border-[rgba(86,91,112,0.26)] bg-[#eef0f7]"
                              : "border-[rgba(64,68,87,0.08)] bg-white/80"
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              {isBlocked ? (
                                <Ban
                                  className="h-3.5 w-3.5 shrink-0 text-[#c95f6b]"
                                  strokeWidth={1.5}
                                />
                              ) : cand.canPost ? (
                                <CheckCircle2
                                  className="h-3.5 w-3.5 shrink-0 text-[#3f9c7b]"
                                  strokeWidth={1.5}
                                />
                              ) : (
                                <AlertCircle
                                  className="h-3.5 w-3.5 shrink-0 text-[#b8823c]"
                                  strokeWidth={1.5}
                                />
                              )}
                              <span className="truncate font-medium text-[#34384a]">
                                {cand.displayName}
                              </span>
                            </div>
                            <div className="mt-0.5 truncate font-mono-tabular text-[11px] text-[#8c92a8]">
                              {cand.handle} · ID: {cand.id}
                              {item.platform === "instagram" &&
                              cand.linkedPageName
                                ? ` · Page: ${cand.linkedPageName}`
                                : ""}
                            </div>
                          </div>

                          <div className="flex shrink-0 items-center gap-1.5">
                            {isBlocked ? (
                              <>
                                <span className="rounded-full border border-[#f0c0c4] bg-[#fdecee] px-2 py-0.5 font-mono-tabular text-[11px] text-[#b83c44]">
                                  Never post
                                </span>
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() =>
                                    void handleBoundAccountAction(
                                      item.platform as "facebook" | "instagram",
                                      cand.id,
                                      "unblock",
                                    )
                                  }
                                  className="aero-btn-secondary rounded-full px-2.5 py-0.5 text-[11px] font-medium disabled:opacity-50"
                                >
                                  Unblock
                                </button>
                              </>
                            ) : isActive ? (
                              <>
                                <span className="rounded-full border border-[#a9dfc9] bg-[#e6f7f0] px-2 py-0.5 font-mono-tabular text-[11px] text-[#237859]">
                                  Active
                                </span>
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() =>
                                    void handleBoundAccountAction(
                                      item.platform as "facebook" | "instagram",
                                      cand.id,
                                      "block",
                                    )
                                  }
                                  title="Block this account so YanuDashboard never posts here"
                                  className="rounded-full border border-[#f0c0c4] bg-white/70 px-2 py-0.5 text-[11px] text-[#b83c44] hover:bg-[#fdecee] disabled:opacity-50"
                                >
                                  Never post
                                </button>
                              </>
                            ) : cand.canPost ? (
                              <>
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() =>
                                    void handleBoundAccountAction(
                                      item.platform as "facebook" | "instagram",
                                      cand.id,
                                      "select",
                                    )
                                  }
                                  className="aero-btn-secondary rounded-full px-2.5 py-0.5 text-[11px] font-medium disabled:opacity-50"
                                >
                                  Use for posting
                                </button>
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() =>
                                    void handleBoundAccountAction(
                                      item.platform as "facebook" | "instagram",
                                      cand.id,
                                      "block",
                                    )
                                  }
                                  title="Block this account so YanuDashboard never posts here"
                                  className="rounded-full border border-[#f0c0c4] bg-white/70 px-2 py-0.5 text-[11px] text-[#b83c44] hover:bg-[#fdecee] disabled:opacity-50"
                                >
                                  Never post
                                </button>
                              </>
                            ) : (
                              <span className="rounded-full border border-[#efd2a8] bg-[#fef4e6] px-2 py-0.5 font-mono-tabular text-[11px] text-[#9e621f]">
                                Cannot post
                              </span>
                            )}
                          </div>
                        </div>

                        {!cand.canPost && cand.reason ? (
                          <p className="mt-1.5 text-[11px] leading-4 text-[#9e621f]">
                            {cand.reason}
                          </p>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : null}

            {item.configured && !item.connected ? (
              <div className="mt-3 rounded-[10px] border border-[rgba(64,68,87,0.08)] bg-[#eef0f7] px-3 py-2 text-[12px] text-[#646a82]">
                Live OAuth credentials detected in env — click <strong className="font-medium text-[#34384a]">Connect</strong> to sign in and load your actual bound accounts.
              </div>
            ) : null}

            {!item.configured ? (
              <div className="mt-3 text-[12px] text-[#8c92a8]">
                Configure{" "}
                {ENV_HINTS[item.platform].map((envVar, idx) => (
                  <span key={envVar}>
                    {idx > 0 ? " and " : ""}
                    <code className="font-mono-tabular text-[#646a82]">
                      {envVar}
                    </code>
                  </span>
                ))}{" "}
                in Vercel env vars for live OAuth.
              </div>
            ) : null}
          </div>

          <div className="mt-5 flex items-center gap-2 border-t border-[rgba(64,68,87,0.08)] pt-4">
            <a
              href={`/api/oauth/${item.platform}/start`}
              className="aero-btn-primary inline-flex h-9 items-center gap-2 rounded-full px-4 text-[13px] font-medium"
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
                className="aero-btn-secondary inline-flex h-9 items-center gap-1.5 rounded-full px-3.5 text-[13px] text-[#626880] disabled:opacity-50"
              >
                <Unlink className="h-3.5 w-3.5" strokeWidth={1.5} />
                <span>Disconnect</span>
              </button>
            ) : null}
          </div>
        </div>
      ))}
      </div>
    </div>
  );
}
