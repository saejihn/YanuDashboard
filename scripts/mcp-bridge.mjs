#!/usr/bin/env node
/**
 * Local stdio MCP bridge for Claude Desktop, Claude Code, and Antigravity.
 *
 * Environment variables:
 *   YANU_API_URL  e.g. https://your-app.vercel.app (or http://localhost:3000)
 *   YANU_API_KEY  Bearer API key generated in YanuDashboard -> AI Connectors
 */
import fs from "node:fs";
import path from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

const BASE_URL = (process.env.YANU_API_URL || "http://localhost:3000").replace(
  /\/+$/,
  "",
);
const API_KEY = process.env.YANU_API_KEY || "";

if (!API_KEY) {
  console.error("YANU_API_KEY is required for scripts/mcp-bridge.mjs");
  process.exit(1);
}

async function apiRequest(endpoint, options = {}) {
  const res = await fetch(`${BASE_URL}${endpoint}`, {
    ...options,
    headers: {
      authorization: `Bearer ${API_KEY}`,
      "content-type": "application/json",
      ...(options.headers || {}),
    },
  });
  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    json = { raw: text };
  }
  if (!res.ok) {
    throw new Error(json.error || `Request failed (${res.status})`);
  }
  return json;
}

async function uploadLocalFile(localPath) {
  const stat = fs.statSync(localPath);
  const filename = path.basename(localPath);
  const presigned = await apiRequest("/api/v1/media/presign", {
    method: "POST",
    body: JSON.stringify({
      filename,
      mimeType: "video/mp4",
      sizeBytes: stat.size,
    }),
  });

  if (presigned.mode === "s3" && presigned.uploadUrl) {
    const bytes = fs.readFileSync(localPath);
    const putRes = await fetch(presigned.uploadUrl, {
      method: "PUT",
      headers: { "content-type": "video/mp4" },
      body: bytes,
    });
    if (!putRes.ok) {
      throw new Error(`Direct S3 upload failed (${putRes.status})`);
    }
  }

  const completed = await apiRequest("/api/v1/media/complete", {
    method: "POST",
    body: JSON.stringify({
      filename,
      mimeType: "video/mp4",
      sizeBytes: stat.size,
      storageKey: presigned.storageKey,
      publicUrl: presigned.publicUrl,
    }),
  });
  return completed.media;
}

const server = new McpServer({
  name: "yanu-dashboard-bridge",
  version: "0.1.0",
});

const platformEnum = z.enum(["youtube", "instagram", "facebook", "tiktok"]);

server.tool(
  "list_connected_platforms",
  "List connected social platforms and capabilities.",
  {},
  async () => {
    const data = await apiRequest("/api/v1/platforms");
    return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
  },
);

server.tool(
  "preview_reel",
  "Preview formatted caption, title, hashtags, and warnings across platforms.",
  {
    title: z.string().optional(),
    description: z.string(),
    hashtags: z.array(z.string()).default([]),
    platforms: z.array(platformEnum).optional(),
  },
  async (args) => {
    const data = await apiRequest("/api/v1/posts/preview", {
      method: "POST",
      body: JSON.stringify(args),
    });
    return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
  },
);

server.tool(
  "publish_reel",
  "Publish a 9:16 Reel from a local_file_path or public video_url to connected platforms.",
  {
    local_file_path: z.string().optional(),
    video_url: z.string().optional(),
    title: z.string().optional(),
    description: z.string(),
    hashtags: z.array(z.string()).default([]),
    platforms: z.array(platformEnum).optional(),
  },
  async (args) => {
    let mediaAssetId;
    if (args.local_file_path) {
      const media = await uploadLocalFile(args.local_file_path);
      mediaAssetId = media.id;
    }
    const data = await apiRequest("/api/v1/posts", {
      method: "POST",
      body: JSON.stringify({
        mediaAssetId,
        videoUrl: args.video_url,
        title: args.title,
        description: args.description,
        hashtags: args.hashtags,
        platforms: args.platforms,
        publish: true,
      }),
    });
    return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
  },
);

server.tool(
  "get_post_status",
  "Poll per-platform publish status and complete ready Instagram containers.",
  { post_id: z.string() },
  async ({ post_id }) => {
    const data = await apiRequest(`/api/v1/posts/${encodeURIComponent(post_id)}`);
    return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
  },
);

server.tool(
  "list_posts",
  "List YanuDashboard posts and recent remote platform posts.",
  { include_remote: z.boolean().optional() },
  async ({ include_remote }) => {
    const q = include_remote === false ? "?include_remote=false" : "";
    const data = await apiRequest(`/api/v1/posts${q}`);
    return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
  },
);

server.tool(
  "list_comments",
  "List comments for a post_id or external (platform, remote_post_id).",
  {
    post_id: z.string().optional(),
    platform: platformEnum.optional(),
    remote_post_id: z.string().optional(),
  },
  async ({ post_id, platform, remote_post_id }) => {
    const params = new URLSearchParams();
    if (post_id) params.set("postId", post_id);
    if (platform) params.set("platform", platform);
    if (remote_post_id) params.set("remotePostId", remote_post_id);
    const data = await apiRequest(`/api/v1/comments?${params.toString()}`);
    return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
  },
);

server.tool(
  "post_comment",
  "Post a comment or reply on connected platforms.",
  {
    post_id: z.string().optional(),
    platforms: z.array(platformEnum).optional(),
    platform: platformEnum.optional(),
    remote_post_id: z.string().optional(),
    text: z.string().min(1),
    parent_comment_id: z.string().optional(),
  },
  async (args) => {
    const data = await apiRequest("/api/v1/comments", {
      method: "POST",
      body: JSON.stringify({
        postId: args.post_id,
        platforms: args.platforms,
        platform: args.platform,
        remotePostId: args.remote_post_id,
        text: args.text,
        parentCommentId: args.parent_comment_id,
      }),
    });
    return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
  },
);

const transport = new StdioServerTransport();
await server.connect(transport);
