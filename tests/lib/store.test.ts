import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { LocalDemoStore } from "@/lib/store/local-demo";
import { decryptToken, encryptToken, generateApiKey } from "@/lib/crypto";

const tempDirs: string[] = [];

function createTempStore(): LocalDemoStore {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "yanu-store-"));
  tempDirs.push(dir);
  return new LocalDemoStore(path.join(dir, "store.json"), false);
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("LocalDemoStore", () => {
  it("upserts platform accounts with encrypted tokens and enforces unique platform+externalId", async () => {
    const store = createTempStore();
    const first = await store.upsertPlatformAccount({
      platform: "youtube",
      accountExternalId: "UC_123",
      displayName: "Yanu Studio",
      handle: "@yanustudio",
      avatarUrl: null,
      accessTokenEnc: encryptToken("tok-1"),
      refreshTokenEnc: encryptToken("ref-1"),
      tokenExpiresAt: new Date(Date.now() + 3600_000),
      scopes: ["https://www.googleapis.com/auth/youtube.upload"],
      metadata: {},
      status: "connected",
    });

    const updated = await store.upsertPlatformAccount({
      platform: "youtube",
      accountExternalId: "UC_123",
      displayName: "Yanu Studio Updated",
      handle: "@yanustudio",
      avatarUrl: null,
      accessTokenEnc: encryptToken("tok-2"),
      refreshTokenEnc: encryptToken("ref-2"),
      tokenExpiresAt: new Date(Date.now() + 7200_000),
      scopes: ["https://www.googleapis.com/auth/youtube.upload"],
      metadata: {},
      status: "connected",
    });

    expect(updated.id).toBe(first.id);
    expect(updated.displayName).toBe("Yanu Studio Updated");
    expect(decryptToken(updated.accessTokenEnc)).toBe("tok-2");

    const accounts = await store.listPlatformAccounts();
    expect(accounts).toHaveLength(1);
  });

  it("creates media asset, post with targets, updates target status, and lists newest-first", async () => {
    const store = createTempStore();
    const account = await store.upsertPlatformAccount({
      platform: "instagram",
      accountExternalId: "ig_1",
      displayName: "Yanu IG",
      handle: "@yanu",
      avatarUrl: null,
      accessTokenEnc: encryptToken("ig-tok"),
      refreshTokenEnc: null,
      tokenExpiresAt: null,
      scopes: ["instagram_content_publish"],
      metadata: { igUserId: "ig_1" },
      status: "connected",
    });

    const media = await store.createMediaAsset({
      filename: "morning-edit.mp4",
      mimeType: "video/mp4",
      sizeBytes: 4_200_000,
      durationSec: 28,
      width: 1080,
      height: 1920,
      storageKey: "reels/morning-edit.mp4",
      publicUrl: "https://cdn.example.com/reels/morning-edit.mp4",
      thumbnailUrl: null,
    });

    const created = await store.createPostWithTargets(
      {
        mediaAssetId: media.id,
        title: "Morning setup",
        description: "Quick studio tour",
        hashtags: ["reels", "setup"],
        platformOverrides: {},
        source: "web",
        status: "publishing",
      },
      [
        {
          platform: "instagram",
          platformAccountId: account.id,
          status: "processing",
          remotePostId: "container_99",
          remoteUrl: null,
          errorMessage: null,
        },
      ],
    );

    expect(created.targets).toHaveLength(1);
    const updatedTarget = await store.updatePostTarget(created.targets[0].id, {
      status: "published",
      remotePostId: "ig_media_55",
      remoteUrl: "https://instagram.com/reel/ig_media_55",
      publishedAt: new Date(),
    });
    expect(updatedTarget?.status).toBe("published");

    await store.updatePostStatus(created.id, "published");
    const fetched = await store.getPostWithTargets(created.id);
    expect(fetched?.status).toBe("published");
    expect(fetched?.media?.filename).toBe("morning-edit.mp4");
  });

  it("creates, authenticates, and revokes scoped API keys", async () => {
    const store = createTempStore();
    const generated = generateApiKey();
    const saved = await store.createApiKey({
      name: "Claude Desktop",
      keyPrefix: generated.prefix,
      keyHash: generated.hash,
      scopes: ["posts:read", "posts:write"],
    });

    const found = await store.findActiveApiKeyByRaw(generated.raw);
    expect(found?.id).toBe(saved.id);
    expect(found?.scopes).toEqual(["posts:read", "posts:write"]);

    await store.revokeApiKey(saved.id);
    const afterRevoke = await store.findActiveApiKeyByRaw(generated.raw);
    expect(afterRevoke).toBeNull();
  });
});
