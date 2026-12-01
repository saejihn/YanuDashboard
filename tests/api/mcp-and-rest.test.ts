import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { generateApiKey } from "@/lib/crypto";
import { LocalDemoStore } from "@/lib/store/local-demo";
import { setStoreForTesting } from "@/lib/store";
import { authorizeRequest } from "@/lib/api-guard";
import { invokeMcpToolForTesting } from "@/lib/mcp/server";
import { POST as createPostRoute } from "@/app/api/v1/posts/route";
import { GET as getPostRoute } from "@/app/api/v1/posts/[id]/route";

const tempDirs: string[] = [];

function setupStore(): LocalDemoStore {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "yanu-api-"));
  tempDirs.push(dir);
  const store = new LocalDemoStore(path.join(dir, "store.json"), true);
  setStoreForTesting(store);
  return store;
}

afterEach(() => {
  setStoreForTesting(null);
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("REST API guard and MCP server", () => {
  it("rejects unauthenticated requests with 401 and enforces API key scopes with 403", async () => {
    const store = setupStore();
    const unauthReq = new Request("http://localhost:3000/api/v1/posts", {
      method: "POST",
    });
    const unauth = await authorizeRequest(unauthReq, "posts:write");
    expect(unauth.ok).toBe(false);
    if (!unauth.ok) expect(unauth.status).toBe(401);

    const readOnly = generateApiKey();
    await store.createApiKey({
      name: "Read Only Agent",
      keyPrefix: readOnly.prefix,
      keyHash: readOnly.hash,
      scopes: ["posts:read"],
    });

    const readReq = new Request("http://localhost:3000/api/v1/posts", {
      method: "POST",
      headers: {
        authorization: `Bearer ${readOnly.raw}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        videoUrl: "https://cdn.example.com/reel.mp4",
        description: "Blocked publish",
        hashtags: ["test"],
      }),
    });
    const res = await createPostRoute(readReq);
    expect(res.status).toBe(403);
  });

  it("executes full MCP workflow: preview_reel -> publish_reel -> get_post_status -> post_comment", async () => {
    setupStore();

    const preview = await invokeMcpToolForTesting(
      ["posts:read"],
      "preview_reel",
      {
        title: "Agent Reel",
        description: "Posted by Claude",
        hashtags: ["ai", "reels"],
      },
    );
    expect(preview.isError).toBeFalsy();
    expect(JSON.stringify(preview.content)).toContain("#Shorts");

    // Scope check: read-only key cannot call publish_reel
    const blocked = await invokeMcpToolForTesting(
      ["posts:read"],
      "publish_reel",
      {
        video_url: "https://cdn.example.com/reel.mp4",
        description: "Should be blocked",
        hashtags: ["test"],
      },
    );
    expect(blocked.isError).toBe(true);

    // Full scope key can publish, poll status, and comment
    const pub = await invokeMcpToolForTesting(
      ["posts:read", "posts:write", "comments:write"],
      "publish_reel",
      {
        video_url: "https://cdn.example.com/reel.mp4",
        title: "Agent Reel",
        description: "Posted by Antigravity",
        hashtags: ["reels"],
        platforms: ["youtube", "instagram"],
      },
    );
    expect(pub.isError).toBeFalsy();
    const pubData = JSON.parse(pub.content[0].text) as { post: { id: string } };
    expect(pubData.post.id).toBeTruthy();

    const status = await invokeMcpToolForTesting(
      ["posts:read"],
      "get_post_status",
      { post_id: pubData.post.id },
    );
    expect(status.isError).toBeFalsy();
    const statusData = JSON.parse(status.content[0].text) as {
      post: { status: string };
    };
    expect(statusData.post.status).toBe("published");

    // Verify REST GET /api/v1/posts/:id returns the same published post
    const fullKey = generateApiKey();
    await (await import("@/lib/store")).getStore().createApiKey({
      name: "Full Agent",
      keyPrefix: fullKey.prefix,
      keyHash: fullKey.hash,
      scopes: ["posts:read", "posts:write", "comments:write"],
    });
    const getRes = await getPostRoute(
      new Request(`http://localhost:3000/api/v1/posts/${pubData.post.id}`, {
        headers: { authorization: `Bearer ${fullKey.raw}` },
      }),
      { params: Promise.resolve({ id: pubData.post.id }) },
    );
    expect(getRes.status).toBe(200);

    const cmt = await invokeMcpToolForTesting(
      ["comments:write"],
      "post_comment",
      {
        post_id: pubData.post.id,
        text: "Link in bio",
      },
    );
    expect(cmt.isError).toBeFalsy();
    expect(JSON.stringify(cmt.content)).toContain("Link in bio");
  });
});
