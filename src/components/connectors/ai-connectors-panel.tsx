"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Check, Copy, Plus, Trash2 } from "lucide-react";
import type { ApiScope } from "@/lib/auth";

interface ApiKeyItem {
  id: string;
  name: string;
  keyPrefix: string;
  scopes: ApiScope[];
  lastUsedAt: string | null;
  revokedAt: string | null;
  createdAt: string;
}

const SCOPE_OPTIONS: Array<{ scope: ApiScope; label: string }> = [
  { scope: "posts:read", label: "Read posts and previews" },
  { scope: "posts:write", label: "Publish Reels directly" },
  { scope: "comments:write", label: "Post comments and replies" },
];

export function AiConnectorsPanel() {
  const [keys, setKeys] = useState<ApiKeyItem[]>([]);
  const [name, setName] = useState("Claude / Antigravity");
  const [scopes, setScopes] = useState<ApiScope[]>([
    "posts:read",
    "posts:write",
    "comments:write",
  ]);
  const [creating, setCreating] = useState(false);
  const [newlyCreatedKey, setNewlyCreatedKey] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [origin, setOrigin] = useState("https://your-app.vercel.app");

  const loadKeys = useCallback(async () => {
    const res = await fetch("/api/keys");
    if (!res.ok) return;
    const data = (await res.json()) as { keys: ApiKeyItem[] };
    setKeys(data.keys);
  }, []);

  useEffect(() => {
    setOrigin(window.location.origin);
    void loadKeys();
  }, [loadKeys]);

  async function handleCreate(e: FormEvent) {
    e.preventDefault();
    if (!name.trim() || scopes.length === 0) return;
    setCreating(true);
    try {
      const res = await fetch("/api/keys", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: name.trim(), scopes }),
      });
      if (!res.ok) return;
      const data = (await res.json()) as { rawKey: string };
      setNewlyCreatedKey(data.rawKey);
      await loadKeys();
    } finally {
      setCreating(false);
    }
  }

  async function handleRevoke(id: string) {
    await fetch(`/api/keys/${id}`, { method: "DELETE" });
    await loadKeys();
  }

  function copyText(id: string, text: string) {
    navigator.clipboard.writeText(text).catch(() => {});
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1800);
  }

  const keyPlaceholder = newlyCreatedKey ?? "yanu_YOUR_API_KEY";

  const httpMcpSnippet = JSON.stringify(
    {
      mcpServers: {
        "yanu-dashboard": {
          url: `${origin}/api/mcp`,
          headers: {
            Authorization: `Bearer ${keyPlaceholder}`,
          },
        },
      },
    },
    null,
    2,
  );

  const stdioMcpSnippet = JSON.stringify(
    {
      mcpServers: {
        "yanu-dashboard": {
          command: "node",
          args: ["scripts/mcp-bridge.mjs"],
          env: {
            YANU_API_URL: origin,
            YANU_API_KEY: keyPlaceholder,
          },
        },
      },
    },
    null,
    2,
  );

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left: Create & manage API keys */}
        <div className="space-y-5 rounded-[16px] border border-[rgba(237,237,237,0.08)] bg-[#19191b] p-5 lg:col-span-5">
          <div>
            <h2 className="text-[15px] font-medium text-[#ededed]">
              Scoped API keys
            </h2>
            <p className="mt-0.5 text-[13px] text-[#85858b]">
              Issue bearer tokens for Claude, Antigravity, or custom automation.
            </p>
          </div>

          <form onSubmit={handleCreate} className="space-y-3">
            <div>
              <label
                htmlFor="key-name"
                className="mb-1.5 block text-[12px] text-[#a1a1a6]"
              >
                Connector name
              </label>
              <input
                id="key-name"
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="h-9 w-full rounded-[8px] border border-[rgba(237,237,237,0.08)] bg-[#232325] px-3 text-[13px] text-[#ededed]"
              />
            </div>

            <div className="space-y-1.5">
              <div className="text-[12px] text-[#a1a1a6]">Permissions</div>
              {SCOPE_OPTIONS.map((opt) => (
                <label
                  key={opt.scope}
                  className="flex items-center justify-between rounded-[8px] border border-[rgba(237,237,237,0.06)] bg-[#141415] px-3 py-2 text-[13px] text-[#a1a1a6]"
                >
                  <span>{opt.label}</span>
                  <input
                    type="checkbox"
                    checked={scopes.includes(opt.scope)}
                    onChange={(e) =>
                      setScopes((prev) =>
                        e.target.checked
                          ? [...prev, opt.scope]
                          : prev.filter((s) => s !== opt.scope),
                      )
                    }
                    className="h-4 w-4 accent-[#e57c3a]"
                  />
                </label>
              ))}
            </div>

            <button
              type="submit"
              disabled={creating || scopes.length === 0}
              className="inline-flex h-9 w-full items-center justify-center gap-2 rounded-[8px] bg-[#ededed] px-4 text-[13px] font-medium text-[#141415] hover:bg-white disabled:opacity-50"
            >
              <Plus className="h-4 w-4" strokeWidth={1.5} />
              <span>{creating ? "Generating" : "Generate API key"}</span>
            </button>
          </form>

          {newlyCreatedKey ? (
            <div className="rounded-[10px] border border-[#e57c3a]/50 bg-[#141415] p-3">
              <div className="flex items-center justify-between text-[12px] text-[#e57c3a]">
                <span>Copy your key now (shown once)</span>
                <button
                  type="button"
                  onClick={() => copyText("new-key", newlyCreatedKey)}
                  className="inline-flex items-center gap-1 text-[#ededed]"
                >
                  {copiedId === "new-key" ? (
                    <Check className="h-3.5 w-3.5" strokeWidth={1.5} />
                  ) : (
                    <Copy className="h-3.5 w-3.5" strokeWidth={1.5} />
                  )}
                  <span>{copiedId === "new-key" ? "Copied" : "Copy"}</span>
                </button>
              </div>
              <code className="mt-2 block break-all font-mono-tabular text-[12px] text-[#ededed]">
                {newlyCreatedKey}
              </code>
            </div>
          ) : null}

          <div className="space-y-2 border-t border-[rgba(237,237,237,0.08)] pt-4">
            <div className="text-[12px] text-[#85858b]">Active keys</div>
            {keys.length === 0 ? (
              <p className="text-[13px] text-[#85858b]">No keys issued yet</p>
            ) : (
              keys.map((k) => (
                <div
                  key={k.id}
                  className="flex items-center justify-between rounded-[8px] border border-[rgba(237,237,237,0.06)] bg-[#141415] px-3 py-2 text-[12px]"
                >
                  <div>
                    <div className="font-medium text-[#ededed]">
                      {k.name}{" "}
                      {k.revokedAt ? (
                        <span className="text-[#e5484d]">(revoked)</span>
                      ) : null}
                    </div>
                    <div className="font-mono-tabular text-[11px] text-[#85858b]">
                      {k.keyPrefix}… · {k.scopes.join(", ")}
                    </div>
                  </div>
                  {!k.revokedAt ? (
                    <button
                      type="button"
                      onClick={() => void handleRevoke(k.id)}
                      aria-label={`Revoke ${k.name}`}
                      className="text-[#85858b] hover:text-[#e5484d]"
                    >
                      <Trash2 className="h-4 w-4" strokeWidth={1.5} />
                    </button>
                  ) : null}
                </div>
              ))
            )}
          </div>
        </div>

        {/* Right: MCP Config Snippets for Claude & Antigravity */}
        <div className="space-y-5 rounded-[16px] border border-[rgba(237,237,237,0.08)] bg-[#19191b] p-5 lg:col-span-7">
          <div>
            <h2 className="text-[15px] font-medium text-[#ededed]">
              MCP configuration for Claude and Antigravity
            </h2>
            <p className="mt-0.5 text-[13px] text-[#85858b]">
              Exposes{" "}
              <code className="font-mono-tabular text-[#a1a1a6]">publish_reel</code>,{" "}
              <code className="font-mono-tabular text-[#a1a1a6]">preview_reel</code>,{" "}
              <code className="font-mono-tabular text-[#a1a1a6]">get_post_status</code>,{" "}
              <code className="font-mono-tabular text-[#a1a1a6]">list_posts</code>,{" "}
              <code className="font-mono-tabular text-[#a1a1a6]">list_comments</code>, and{" "}
              <code className="font-mono-tabular text-[#a1a1a6]">post_comment</code>.
            </p>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[13px] font-medium text-[#ededed]">
                Streamable HTTP MCP (recommended for hosted Vercel URL)
              </span>
              <button
                type="button"
                onClick={() => copyText("http-mcp", httpMcpSnippet)}
                className="inline-flex items-center gap-1 text-[12px] text-[#a1a1a6] hover:text-[#ededed]"
              >
                {copiedId === "http-mcp" ? (
                  <Check className="h-3.5 w-3.5" strokeWidth={1.5} />
                ) : (
                  <Copy className="h-3.5 w-3.5" strokeWidth={1.5} />
                )}
                <span>{copiedId === "http-mcp" ? "Copied" : "Copy"}</span>
              </button>
            </div>
            <pre className="overflow-x-auto rounded-[10px] border border-[rgba(237,237,237,0.08)] bg-[#141415] p-3.5 font-mono-tabular text-[12px] leading-5 text-[#a1a1a6]">
              {httpMcpSnippet}
            </pre>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[13px] font-medium text-[#ededed]">
                Local stdio MCP bridge (supports uploading local MP4 files)
              </span>
              <button
                type="button"
                onClick={() => copyText("stdio-mcp", stdioMcpSnippet)}
                className="inline-flex items-center gap-1 text-[12px] text-[#a1a1a6] hover:text-[#ededed]"
              >
                {copiedId === "stdio-mcp" ? (
                  <Check className="h-3.5 w-3.5" strokeWidth={1.5} />
                ) : (
                  <Copy className="h-3.5 w-3.5" strokeWidth={1.5} />
                )}
                <span>{copiedId === "stdio-mcp" ? "Copied" : "Copy"}</span>
              </button>
            </div>
            <pre className="overflow-x-auto rounded-[10px] border border-[rgba(237,237,237,0.08)] bg-[#141415] p-3.5 font-mono-tabular text-[12px] leading-5 text-[#a1a1a6]">
              {stdioMcpSnippet}
            </pre>
          </div>
        </div>
      </div>
    </div>
  );
}
