import { afterEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { LocalDemoStore } from "@/lib/store/local-demo";
import { setStoreForTesting } from "@/lib/store";
import { OWNER_SESSION_COOKIE, createOwnerSessionCookieValue, safeEqual } from "@/lib/auth";
import { getEnv } from "@/lib/env";
import { validatePublicVideoUrl } from "@/lib/media/s3";
import { POST as loginRoute } from "@/app/api/auth/login/route";
import { POST as completeRoute } from "@/app/api/v1/media/complete/route";
import { POST as presignRoute } from "@/app/api/v1/media/presign/route";

const tempDirs: string[] = [];

function setupStore(): LocalDemoStore {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "yanu-sec-"));
  tempDirs.push(dir);
  const store = new LocalDemoStore(path.join(dir, "store.json"), true);
  setStoreForTesting(store);
  return store;
}

afterEach(() => {
  setStoreForTesting(null);
  vi.unstubAllEnvs();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && fs.existsSync(dir)) fs.rmSync(dir, { recursive: true, force: true });
  }
});

function login(password: string, ip = "203.0.113.7") {
  return loginRoute(
    new Request("http://localhost:3000/api/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json", "x-forwarded-for": `${ip}, 10.0.0.1` },
      body: JSON.stringify({ password }),
    }),
  );
}

function ownerPost(url: string, body: unknown) {
  return new Request(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      cookie: `${OWNER_SESSION_COOKIE}=${createOwnerSessionCookieValue()}`,
    },
    body: JSON.stringify(body),
  });
}

describe("production secrets", () => {
  it("refuses to fall back to the public defaults in production", () => {
    vi.stubEnv("VERCEL_ENV", "production");
    vi.stubEnv("OWNER_PASSWORD", "");
    vi.stubEnv("SESSION_SECRET", "s".repeat(40));
    vi.stubEnv("TOKEN_ENCRYPTION_KEY", "a".repeat(64));
    expect(() => getEnv()).toThrow(/OWNER_PASSWORD/);
  });

  it("still uses dev defaults outside production", () => {
    vi.stubEnv("VERCEL_ENV", "");
    vi.stubEnv("OWNER_PASSWORD", "");
    expect(getEnv().ownerPassword).toBe("changeme-local-dev");
  });
});

describe("login lockout", () => {
  it("locks an IP after 5 wrong passwords, even for the right one", async () => {
    setupStore();
    for (let i = 0; i < 5; i++) expect((await login("wrong")).status).toBe(401);
    expect((await login("changeme-local-dev")).status).toBe(429);
    // another IP is unaffected
    expect((await login("changeme-local-dev", "198.51.100.9")).status).toBe(200);
  });

  it("a successful login resets the counter", async () => {
    setupStore();
    for (let i = 0; i < 4; i++) await login("wrong");
    expect((await login("changeme-local-dev")).status).toBe(200);
    for (let i = 0; i < 4; i++) expect((await login("wrong")).status).toBe(401);
  });
});

describe("media input validation", () => {
  it("rejects private, local and non-https video URLs", () => {
    for (const bad of [
      "http://cdn.example.com/a.mp4",
      "https://localhost/a.mp4",
      "https://127.0.0.1/a.mp4",
      "https://10.1.2.3/a.mp4",
      "https://192.168.0.5/a.mp4",
      "https://169.254.169.254/latest/meta-data",
      "https://[::1]/a.mp4",
      "https://metadata.google.internal/a.mp4",
    ]) {
      expect(() => validatePublicVideoUrl(bad), bad).toThrow();
    }
    expect(validatePublicVideoUrl("https://cdn.example.com/a.mp4")).toBe("https://cdn.example.com/a.mp4");
  });

  it("only accepts storage keys the dashboard issued", async () => {
    setupStore();
    const body = { filename: "a.mp4", sizeBytes: 10, publicUrl: "https://cdn.example.com/a.mp4" };
    const bad = await completeRoute(
      ownerPost("http://localhost:3000/api/v1/media/complete", { ...body, storageKey: "reels/../secret.mp4" }),
    );
    expect(bad.status).toBe(400);
    const good = await completeRoute(
      ownerPost("http://localhost:3000/api/v1/media/complete", {
        ...body,
        storageKey: "reels/1796647102264-628edadb-34_Giant_Lanterns.mp4",
      }),
    );
    expect(good.status).toBe(201);
  });

  it("presign only accepts videos of a sane size", async () => {
    setupStore();
    const url = "http://localhost:3000/api/v1/media/presign";
    expect((await presignRoute(ownerPost(url, { filename: "a.exe", mimeType: "application/x-msdownload", sizeBytes: 10 }))).status).toBe(400);
    expect((await presignRoute(ownerPost(url, { filename: "a.mp4", mimeType: "video/mp4", sizeBytes: 5 * 1024 ** 3 }))).status).toBe(400);
    expect((await presignRoute(ownerPost(url, { filename: "a.mp4", mimeType: "video/mp4", sizeBytes: 1000 }))).status).toBe(200);
  });
});

describe("constant-time compare", () => {
  it("safeEqual compares strings", () => {
    expect(safeEqual("Bearer abc", "Bearer abc")).toBe(true);
    expect(safeEqual("Bearer abc", "Bearer abd")).toBe(false);
    expect(safeEqual("short", "longer")).toBe(false);
  });
});
