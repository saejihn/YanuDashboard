"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Lock } from "lucide-react";

export default function LoginPage() {
  const router = useRouter();
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ password }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        setError(data.error || "Sign in failed");
        return;
      }
      router.push("/");
      router.refresh();
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-[#141415] px-6">
      <div className="studio-enter w-full max-w-[380px] rounded-[16px] border border-[rgba(237,237,237,0.08)] bg-[#19191b] p-6">
        <div className="mb-6 flex items-center gap-3">
          <div className="flex h-8 w-8 items-center justify-center rounded-[8px] border border-[rgba(237,237,237,0.08)] bg-[#232325]">
            <Lock className="h-4 w-4 text-[#a1a1a6]" strokeWidth={1.5} />
          </div>
          <div>
            <h1 className="text-[16px] font-medium leading-none text-[#ededed]">
              YanuDashboard
            </h1>
            <p className="mt-1 text-[13px] text-[#85858b]">
              Owner studio access
            </p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label
              htmlFor="owner-password"
              className="mb-2 block text-[13px] text-[#a1a1a6]"
            >
              Owner password
            </label>
            <input
              id="owner-password"
              type="password"
              autoFocus
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Enter password"
              className="h-10 w-full rounded-[8px] border border-[rgba(237,237,237,0.08)] bg-[#232325] px-3 text-[14px] text-[#ededed] placeholder-[#85858b] transition-colors duration-150 focus:border-[rgba(237,237,237,0.2)]"
            />
          </div>

          {error ? (
            <p className="text-[13px] text-[#e5484d]">{error}</p>
          ) : null}

          <button
            type="submit"
            disabled={submitting || password.length === 0}
            className="h-10 w-full rounded-[8px] bg-[#ededed] px-4 text-[14px] font-medium text-[#141415] transition-[background-color,transform,opacity] duration-150 hover:bg-[#ffffff] active:scale-[0.98] disabled:opacity-50"
          >
            {submitting ? "Signing in" : "Open studio"}
          </button>
        </form>

        <p className="mt-5 text-[12px] text-[#85858b]">
          Local default password is set via{" "}
          <span className="font-mono-tabular text-[#a1a1a6]">OWNER_PASSWORD</span>{" "}
          in your environment.
        </p>
      </div>
    </main>
  );
}
