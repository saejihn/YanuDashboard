import { afterEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createOwnerSessionCookieValue, OWNER_SESSION_COOKIE } from "@/lib/auth";
import { setStoreForTesting } from "@/lib/store";
import { LocalDemoStore } from "@/lib/store/local-demo";
import { GET as oauthStart } from "@/app/api/oauth/[platform]/start/route";
import { GET as oauthCallback } from "@/app/api/oauth/[platform]/callback/route";

const tempDirs: string[] = [];
const originalFetch = globalThis.fetch;
const originalClientId = process.env.GOOGLE_CLIENT_ID;
const originalClientSecret = process.env.GOOGLE_CLIENT_SECRET;

function setupStore(): LocalDemoStore {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "yanu-oauth-"));
  tempDirs.push(dir);
  const store = new LocalDemoStore(path.join(dir, "store.json"), true);
  setStoreForTesting(store);
  return store;
}

afterEach(() => {
  setStoreForTesting(null);
  globalThis.fetch = originalFetch;
  if (originalClientId === undefined) delete process.env.GOOGLE_CLIENT_ID;
  else process.env.GOOGLE_CLIENT_ID = originalClientId;
  if (originalClientSecret === undefined) delete process.env.GOOGLE_CLIENT_SECRET;
  else process.env.GOOGLE_CLIENT_SECRET = originalClientSecret;

  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("OAuth start & callback routes", () => {
  it("completes YouTube PKCE OAuth start -> callback and replaces the seeded demo account", async () => {
    const store = setupStore();
    process.env.GOOGLE_CLIENT_ID = "test-google-client-id";
    process.env.GOOGLE_CLIENT_SECRET = "test-google-client-secret";

    const sessionVal = createOwnerSessionCookieValue();
    const startReq = new Request("http://localhost:3000/api/oauth/youtube/start", {
      headers: { cookie: `${OWNER_SESSION_COOKIE}=${sessionVal}` },
    });

    const startRes = await oauthStart(startReq, {
      params: Promise.resolve({ platform: "youtube" }),
    });
    expect(startRes.status).toBe(307);

    const location = startRes.headers.get("location") ?? "";
    expect(location).toContain("https://accounts.google.com/o/oauth2/v2/auth");
    const authUrl = new URL(location);
    const state = authUrl.searchParams.get("state");
    expect(state).toBeTruthy();
    expect(authUrl.searchParams.get("code_challenge")).toBeTruthy();
    expect(authUrl.searchParams.get("redirect_uri")).toBe(
      "http://localhost:3000/api/oauth/youtube/callback",
    );

    const setCookie = startRes.headers.get("set-cookie") ?? "";
    const stateCookiePair = setCookie.split(";")[0];
    expect(stateCookiePair).toContain("yanu_oauth_state=");

    // Mock Google token + YouTube channel lookup
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === "https://oauth2.googleapis.com/token") {
        return Response.json({
          access_token: "real-yt-access",
          refresh_token: "real-yt-refresh",
          expires_in: 3600,
          scope: "https://www.googleapis.com/auth/youtube.upload",
        });
      }
      if (url.includes("youtube/v3/channels")) {
        return Response.json({
          items: [
            {
              id: "UC_REAL_CHANNEL_999",
              snippet: {
                title: "Paulo Real Channel",
                customUrl: "@pauloreal",
              },
            },
          ],
        });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    }) as unknown as typeof fetch;

    const cbReq = new Request(
      `http://localhost:3000/api/oauth/youtube/callback?code=google_auth_code&state=${encodeURIComponent(state!)}`,
      {
        headers: {
          cookie: `${OWNER_SESSION_COOKIE}=${sessionVal}; ${stateCookiePair}`,
        },
      },
    );

    const cbRes = await oauthCallback(cbReq, {
      params: Promise.resolve({ platform: "youtube" }),
    });
    expect(cbRes.status).toBe(307);
    expect(cbRes.headers.get("location")).toBe(
      "http://localhost:3000/connections?connected=youtube",
    );

    // Verify demo YouTube row was cleanly replaced by the real account
    const ytAcc = await store.getPlatformAccount("youtube");
    expect(ytAcc?.accountExternalId).toBe("UC_REAL_CHANNEL_999");
    expect(ytAcc?.handle).toBe("@pauloreal");
    const allYt = (await store.listPlatformAccounts()).filter(
      (a) => a.platform === "youtube",
    );
    expect(allYt).toHaveLength(1);
  });
});
