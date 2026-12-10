import { NextResponse } from "next/server";
import { z } from "zod";
import {
  OWNER_SESSION_COOKIE,
  createOwnerSessionCookieValue,
  verifyOwnerPassword,
} from "@/lib/auth";
import { getStore } from "@/lib/store";

const MAX_ATTEMPTS = 5;
const LOCK_WINDOW_MS = 15 * 60_000;

/** Vercel sets x-forwarded-for; its first entry is the real client. */
function clientKey(req: Request): string {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || req.headers.get("x-real-ip")?.trim();
  return `login:${ip || "unknown"}`;
}

const loginSchema = z.object({
  password: z.string().min(1),
});

export async function POST(req: Request) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = loginSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Password is required" }, { status: 400 });
  }

  // Count before checking, so parallel guesses can't slip past the limit.
  const key = clientKey(req);
  const attempts = await getStore().countLoginAttempt(key, LOCK_WINDOW_MS);
  if (attempts > MAX_ATTEMPTS) {
    return NextResponse.json(
      { error: "Too many attempts. Try again in 15 minutes." },
      { status: 429, headers: { "retry-after": String(LOCK_WINDOW_MS / 1000) } },
    );
  }

  if (!verifyOwnerPassword(parsed.data.password)) {
    return NextResponse.json({ error: "Incorrect password" }, { status: 401 });
  }

  await getStore().clearLoginAttempts(key);
  const cookieVal = createOwnerSessionCookieValue();
  const res = NextResponse.json({ ok: true });
  res.cookies.set(OWNER_SESSION_COOKIE, cookieVal, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    maxAge: 60 * 60 * 24 * 14,
    path: "/",
  });
  return res;
}
