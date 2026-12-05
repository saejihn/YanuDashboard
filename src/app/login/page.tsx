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
    <main className="flex min-h-screen flex-col">
      <div className="aero-topbar flex h-11 items-center justify-between px-5 text-[11px] tracking-[0.06em]">
        <span className="font-medium text-white uppercase">YANUDASHBOARD</span>
        <span className="text-[#c7cde0] uppercase">OWNER ACCESS</span>
      </div>

      <div className="flex flex-1 items-center justify-center px-6">
        <div className="studio-enter aero-card w-full max-w-[380px] rounded-[20px] p-6">
          <div className="mb-6 flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-full border border-white/90 bg-[#e6ecf8] shadow-xs">
              <Lock className="h-4 w-4 text-[#52576e]" strokeWidth={1.6} />
            </div>
            <div>
              <h1 className="text-[16px] font-medium leading-none text-[#34384a]">
                YanuDashboard
              </h1>
              <p className="mt-1 text-[13px] text-[#8a90a6]">
                Owner studio access
              </p>
            </div>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label
                htmlFor="owner-password"
                className="mb-2 block text-[13px] text-[#626880]"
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
                className="aero-input h-10 w-full rounded-full px-4 text-[14px]"
              />
            </div>

            {error ? (
              <p className="text-[13px] text-[#cf6874]">{error}</p>
            ) : null}

            <button
              type="submit"
              disabled={submitting || password.length === 0}
              className="aero-btn-primary h-10 w-full rounded-full px-5 text-[14px] font-medium disabled:opacity-50"
            >
              {submitting ? "Signing in" : "Open studio"}
            </button>
          </form>

          <p className="mt-5 text-[12px] text-[#8a90a6]">
            Local default password is set via{" "}
            <span className="font-mono-tabular text-[#626880]">OWNER_PASSWORD</span>{" "}
            in your environment.
          </p>
        </div>
      </div>
    </main>
  );
}
