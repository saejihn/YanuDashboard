"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Check, Copy, Plus, Trash2 } from "lucide-react";
import type { ApiScope } from "@/lib/auth";
import { buildAgentPrompt } from "@/lib/ui/agent-prompt";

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

  const agentPrompt = buildAgentPrompt(origin, keyPlaceholder);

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
        <div className="aero-card space-y-5 rounded-[18px] p-5 lg:col-span-5">
          <div>
            <h2 className="text-[15px] font-medium text-[#34384a]">
              Scoped API keys
            </h2>
            <p className="mt-0.5 text-[13px] text-[#8c92a8]">
              Issue bearer tokens for Claude, Antigravity, or custom automation.
            </p>
          </div>

          <form onSubmit={handleCreate} className="space-y-3">
            <div>
              <label
                htmlFor="key-name"
                className="mb-1.5 block text-[12px] text-[#646a82]"
              >
                Connector name
              </label>
              <input
                id="key-name"
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="aero-input h-9 w-full rounded-[9px] px-3 text-[13px]"
              />
            </div>

            <div className="space-y-1.5">
              <div className="text-[12px] text-[#646a82]">Permissions</div>
              {SCOPE_OPTIONS.map((opt) => (
                <label
                  key={opt.scope}
                  className="aero-well flex items-center justify-between rounded-[10px] px-3 py-2 text-[13px] text-[#646a82]"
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
                    className="h-4 w-4 accent-[#565b70]"
                  />
                </label>
              ))}
            </div>

            <button
              type="submit"
              disabled={creating || scopes.length === 0}
              className="aero-btn-primary inline-flex h-9 w-full items-center justify-center gap-2 rounded-full px-5 text-[13px] font-medium disabled:opacity-50"
            >
              <Plus className="h-4 w-4" strokeWidth={1.5} />
              <span>{creating ? "Generating" : "Generate API key"}</span>
            </button>
          </form>

          {newlyCreatedKey ? (
            <div className="rounded-[12px] border border-[rgba(86,91,112,0.26)] bg-[#eef0f7] p-3">
              <div className="flex items-center justify-between text-[12px] text-[#404457]">
                <span>Copy your key now (shown once)</span>
                <button
                  type="button"
                  onClick={() => copyText("new-key", newlyCreatedKey)}
                  className="inline-flex items-center gap-1 font-medium text-[#34384a]"
                >
                  {copiedId === "new-key" ? (
                    <Check className="h-3.5 w-3.5" strokeWidth={1.5} />
                  ) : (
                    <Copy className="h-3.5 w-3.5" strokeWidth={1.5} />
                  )}
                  <span>{copiedId === "new-key" ? "Copied" : "Copy"}</span>
                </button>
              </div>
              <code className="mt-2 block break-all font-mono-tabular text-[12px] text-[#34384a]">
                {newlyCreatedKey}
              </code>
            </div>
          ) : null}

          <div className="space-y-2 border-t border-[rgba(64,68,87,0.08)] pt-4">
            <div className="text-[12px] text-[#8c92a8]">Active keys</div>
            {keys.length === 0 ? (
              <p className="text-[13px] text-[#8c92a8]">No keys issued yet</p>
            ) : (
              keys.map((k) => (
                <div
                  key={k.id}
                  className="aero-well flex items-center justify-between rounded-[10px] px-3 py-2 text-[12px]"
                >
                  <div>
                    <div className="font-medium text-[#34384a]">
                      {k.name}{" "}
                      {k.revokedAt ? (
                        <span className="text-[#d95b64]">(revoked)</span>
                      ) : null}
                    </div>
                    <div className="font-mono-tabular text-[11px] text-[#8c92a8]">
                      {k.keyPrefix}… · {k.scopes.join(", ")}
                    </div>
                  </div>
                  {!k.revokedAt ? (
                    <button
                      type="button"
                      onClick={() => void handleRevoke(k.id)}
                      aria-label={`Revoke ${k.name}`}
                      className="text-[#8c92a8] hover:text-[#d95b64]"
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
        <div className="aero-card space-y-5 rounded-[18px] p-5 lg:col-span-7">
          <div>
            <h2 className="text-[15px] font-medium text-[#34384a]">
              MCP configuration for Claude and Antigravity
            </h2>
            <p className="mt-0.5 text-[13px] text-[#8c92a8]">
              Exposes{" "}
              <code className="font-mono-tabular text-[#646a82]">publish_reel</code>,{" "}
              <code className="font-mono-tabular text-[#646a82]">preview_reel</code>,{" "}
              <code className="font-mono-tabular text-[#646a82]">get_post_status</code>,{" "}
              <code className="font-mono-tabular text-[#646a82]">list_posts</code>,{" "}
              <code className="font-mono-tabular text-[#646a82]">list_comments</code>, and{" "}
              <code className="font-mono-tabular text-[#646a82]">post_comment</code>.
            </p>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[13px] font-medium text-[#34384a]">
                Streamable HTTP MCP (recommended for hosted Vercel URL)
              </span>
              <button
                type="button"
                onClick={() => copyText("http-mcp", httpMcpSnippet)}
                className="inline-flex items-center gap-1 text-[12px] text-[#565b70] hover:underline"
              >
                {copiedId === "http-mcp" ? (
                  <Check className="h-3.5 w-3.5" strokeWidth={1.5} />
                ) : (
                  <Copy className="h-3.5 w-3.5" strokeWidth={1.5} />
                )}
                <span>{copiedId === "http-mcp" ? "Copied" : "Copy"}</span>
              </button>
            </div>
            <pre className="aero-well overflow-x-auto rounded-[12px] p-3.5 font-mono-tabular text-[12px] leading-5 text-[#2d4156]">
              {httpMcpSnippet}
            </pre>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[13px] font-medium text-[#34384a]">
                Local stdio MCP bridge (supports uploading local MP4 files)
              </span>
              <button
                type="button"
                onClick={() => copyText("stdio-mcp", stdioMcpSnippet)}
                className="inline-flex items-center gap-1 text-[12px] text-[#565b70] hover:underline"
              >
                {copiedId === "stdio-mcp" ? (
                  <Check className="h-3.5 w-3.5" strokeWidth={1.5} />
                ) : (
                  <Copy className="h-3.5 w-3.5" strokeWidth={1.5} />
                )}
                <span>{copiedId === "stdio-mcp" ? "Copied" : "Copy"}</span>
              </button>
            </div>
            <pre className="aero-well overflow-x-auto rounded-[12px] p-3.5 font-mono-tabular text-[12px] leading-5 text-[#2d4156]">
              {stdioMcpSnippet}
            </pre>
          </div>
        </div>
      </div>

      {/* Any agent: a plain-language prompt with the REST API and key */}
      <div className="aero-card space-y-3 rounded-[18px] p-5">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-[15px] font-medium text-[#34384a]">Prompt for any AI agent</h2>
            <p className="mt-0.5 text-[13px] text-[#8c92a8]">
              For ChatGPT, Gemini or any agent that can make web requests. Paste it at the start of a chat.
            </p>
          </div>
          <button
            type="button"
            onClick={() => copyText("agent-prompt", agentPrompt)}
            className="inline-flex shrink-0 items-center gap-1 text-[12px] text-[#565b70] hover:underline"
          >
            {copiedId === "agent-prompt" ? (
              <Check className="h-3.5 w-3.5" strokeWidth={1.5} />
            ) : (
              <Copy className="h-3.5 w-3.5" strokeWidth={1.5} />
            )}
            <span>{copiedId === "agent-prompt" ? "Copied" : "Copy prompt"}</span>
          </button>
        </div>
        <p className="text-[12px] text-[#9e621f]">
          {newlyCreatedKey
            ? "This prompt contains your new API key. Only paste it into agents you trust, and revoke the key above if it leaks."
            : "Generate an API key above to fill it in here (keys are shown only once). Until then the prompt has a placeholder."}
        </p>
        <pre className="aero-well max-h-[420px] overflow-auto whitespace-pre-wrap rounded-[12px] p-3.5 font-mono-tabular text-[12px] leading-5 text-[#2d4156]">
          {agentPrompt}
        </pre>
      </div>
    </div>
  );
}
