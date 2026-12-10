import { createHmac, timingSafeEqual } from "node:crypto";
import { getEnv } from "./env";

export type ApiScope = "posts:read" | "posts:write" | "comments:write";

export const ALL_API_SCOPES: ApiScope[] = [
  "posts:read",
  "posts:write",
  "comments:write",
];

export const OWNER_SESSION_COOKIE = "yanu_owner_session";
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 14; // 14 days

function signPayload(payload: string, secret: string): string {
  return createHmac("sha256", secret).update(payload, "utf8").digest("base64url");
}

export function createOwnerSessionCookieValue(secret?: string): string {
  const resolvedSecret = secret ?? getEnv().sessionSecret;
  const expiresAt = Date.now() + SESSION_TTL_MS;
  const payload = `owner.${expiresAt}`;
  const sig = signPayload(payload, resolvedSecret);
  return `${payload}.${sig}`;
}

export function verifyOwnerSessionCookieValue(
  value: string | undefined,
  secret?: string,
): boolean {
  if (!value) return false;
  const resolvedSecret = secret ?? getEnv().sessionSecret;
  const parts = value.split(".");
  if (parts.length !== 3 || parts[0] !== "owner") return false;
  const expiresAt = Number(parts[1]);
  if (!Number.isFinite(expiresAt) || expiresAt < Date.now()) return false;

  const payload = `${parts[0]}.${parts[1]}`;
  const expectedSig = signPayload(payload, resolvedSecret);
  const actualBuf = Buffer.from(parts[2], "utf8");
  const expectedBuf = Buffer.from(expectedSig, "utf8");
  if (actualBuf.length !== expectedBuf.length) return false;
  return timingSafeEqual(actualBuf, expectedBuf);
}

export function parseCookieHeader(
  cookieHeader: string | null,
): Record<string, string> {
  if (!cookieHeader) return {};
  const result: Record<string, string> = {};
  for (const part of cookieHeader.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) result[key] = decodeURIComponent(val);
  }
  return result;
}

export function requireOwnerSession(req: Request, secret?: string): boolean {
  const cookies = parseCookieHeader(req.headers.get("cookie"));
  return verifyOwnerSessionCookieValue(cookies[OWNER_SESSION_COOKIE], secret);
}

/** Constant-time string comparison for secrets. */
export function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a, "utf8");
  const y = Buffer.from(b, "utf8");
  return x.length === y.length && timingSafeEqual(x, y);
}

export function verifyOwnerPassword(
  candidate: string,
  expectedPassword?: string,
): boolean {
  const expected = expectedPassword ?? getEnv().ownerPassword;
  if (!candidate || !expected) return false;
  const a = Buffer.from(candidate, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export function extractBearerToken(req: Request): string | null {
  const header = req.headers.get("authorization");
  if (!header) return null;
  const match = header.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : null;
}
