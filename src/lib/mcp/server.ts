import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { ApiScope } from "@/lib/auth";
import { getPlatformAdapter } from "@/lib/platforms";
import { formatAllPlatforms } from "@/lib/platforms/formatter";
import {
  listCommentsForTarget,
  listUnifiedPosts,
  postCommentForTarget,
} from "@/lib/services/comments";
import {
  createAndStartPublish,
  executePostTargets,
  pollAndAdvancePostStatus,
} from "@/lib/services/publish";
import { getStore } from "@/lib/store";
import { ALL_PLATFORMS, type Platform } from "@/lib/store/types";

export interface McpToolResponse {
  [x: string]: unknown;
  content: Array<{ type: "text"; text: string }>;
  isError?: boolean;
}

function okJson(data: unknown): McpToolResponse {
  return {
    content: [{ type: "text", text: JSON.stringify(data, null, 2) }],
  };
}

function errText(message: string): McpToolResponse {
  return {
    isError: true,
    content: [{ type: "text", text: message }],
  };
}

function hasScope(scopes: ApiScope[], required: ApiScope): boolean {
  return scopes.includes(required);
}

const platformEnum = z.enum(["youtube", "instagram", "facebook", "tiktok"]);

export async function executeMcpTool(
  scopes: ApiScope[],
  name: string,
  args: Record<string, unknown>,
): Promise<McpToolResponse> {
  switch (name) {
    case "list_connected_platforms": {
      if (!hasScope(scopes, "posts:read")) {
        return errText("Missing required scope: posts:read");
      }
      const accounts = await getStore().listPlatformAccounts();
      const byPlatform = new Map(accounts.map((a) => [a.platform, a]));
      return okJson({
        platforms: ALL_PLATFORMS.map((platform) => {
          const acc = byPlatform.get(platform);
          const adapter = getPlatformAdapter(platform);
          return {
            platform,
            connected: Boolean(acc),
            handle: acc?.handle ?? null,
            displayName: acc?.displayName ?? null,
            capabilities: adapter.capabilities,
          };
        }),
      });
    }

    case "preview_reel": {
      if (!hasScope(scopes, "posts:read")) {
        return errText("Missing required scope: posts:read");
      }
      const platforms = (
        Array.isArray(args.platforms) && args.platforms.length > 0
          ? args.platforms
          : ALL_PLATFORMS
      ) as Platform[];
      const previews = formatAllPlatforms(platforms, {
        title: typeof args.title === "string" ? args.title : undefined,
        description:
          typeof args.description === "string" ? args.description : "",
        hashtags: Array.isArray(args.hashtags)
          ? args.hashtags.map(String)
          : [],
        overrides:
          args.overrides && typeof args.overrides === "object"
            ? (args.overrides as Record<string, Record<string, unknown>>)
            : undefined,
      });
      return okJson({ previews });
    }

    case "publish_reel": {
      if (!hasScope(scopes, "posts:write")) {
        return errText("Missing required scope: posts:write");
      }
      try {
        const created = await createAndStartPublish({
          mediaAssetId:
            typeof args.media_asset_id === "string"
              ? args.media_asset_id
              : undefined,
          videoUrl:
            typeof args.video_url === "string" ? args.video_url : undefined,
          filename:
            typeof args.filename === "string" ? args.filename : undefined,
          title: typeof args.title === "string" ? args.title : undefined,
          description:
            typeof args.description === "string" ? args.description : "",
          hashtags: Array.isArray(args.hashtags)
            ? args.hashtags.map(String)
            : [],
          platforms: Array.isArray(args.platforms)
            ? (args.platforms as Platform[])
            : undefined,
          overrides:
            args.overrides && typeof args.overrides === "object"
              ? (args.overrides as Record<string, Record<string, unknown>>)
              : undefined,
          scheduledAt:
            typeof args.scheduled_at === "string" ? args.scheduled_at : null,
          firstComment:
            typeof args.first_comment === "string" ? args.first_comment : undefined,
          scheduledByPlatform:
            args.scheduled_by_platform &&
            typeof args.scheduled_by_platform === "object"
              ? (args.scheduled_by_platform as Partial<
                  Record<Platform, string | null>
                >)
              : undefined,
          source: "mcp",
          publish: true,
        });

        const hasPending = created.targets.some((t) => t.status === "pending");
        const updated = hasPending
          ? await executePostTargets(created.id)
          : created;
        return okJson({
          post: updated ?? created,
          note: "Scheduled targets remain in 'scheduled' status until their scheduledAt time. If any immediate target (such as Instagram) is still processing, call get_post_status with post.id to complete and retrieve final URLs.",
        });
      } catch (err) {
        return errText(
          err instanceof Error ? err.message : "Failed to publish reel",
        );
      }
    }

    case "get_post_status": {
      if (!hasScope(scopes, "posts:read")) {
        return errText("Missing required scope: posts:read");
      }
      const postId = typeof args.post_id === "string" ? args.post_id : "";
      if (!postId) return errText("post_id is required");
      const post = await pollAndAdvancePostStatus(postId);
      if (!post) return errText(`Post ${postId} not found`);
      return okJson({ post });
    }

    case "list_posts": {
      if (!hasScope(scopes, "posts:read")) {
        return errText("Missing required scope: posts:read");
      }
      const includeRemote = args.include_remote !== false;
      const data = await listUnifiedPosts(includeRemote);
      return okJson(data);
    }

    case "list_comments": {
      if (!hasScope(scopes, "posts:read")) {
        return errText("Missing required scope: posts:read");
      }
      try {
        const data = await listCommentsForTarget({
          postId: typeof args.post_id === "string" ? args.post_id : undefined,
          platform:
            typeof args.platform === "string"
              ? (args.platform as Platform)
              : undefined,
          remotePostId:
            typeof args.remote_post_id === "string"
              ? args.remote_post_id
              : undefined,
        });
        return okJson(data);
      } catch (err) {
        return errText(
          err instanceof Error ? err.message : "Failed to list comments",
        );
      }
    }

    case "post_comment": {
      if (!hasScope(scopes, "comments:write")) {
        return errText("Missing required scope: comments:write");
      }
      try {
        const data = await postCommentForTarget({
          postId: typeof args.post_id === "string" ? args.post_id : undefined,
          platforms: Array.isArray(args.platforms)
            ? (args.platforms as Platform[])
            : undefined,
          platform:
            typeof args.platform === "string"
              ? (args.platform as Platform)
              : undefined,
          remotePostId:
            typeof args.remote_post_id === "string"
              ? args.remote_post_id
              : undefined,
          text: typeof args.text === "string" ? args.text : "",
          parentCommentId:
            typeof args.parent_comment_id === "string"
              ? args.parent_comment_id
              : undefined,
        });
        return okJson(data);
      } catch (err) {
        return errText(
          err instanceof Error ? err.message : "Failed to post comment",
        );
      }
    }

    default:
      return errText(`Unknown tool: ${name}`);
  }
}

export function invokeMcpToolForTesting(
  scopes: ApiScope[],
  name: string,
  args: Record<string, unknown>,
): Promise<McpToolResponse> {
  return executeMcpTool(scopes, name, args);
}

export function createYanuMcpServer(scopes: ApiScope[]): McpServer {
  const server = new McpServer({
    name: "yanu-dashboard",
    version: "0.1.0",
  });

  server.tool(
    "list_connected_platforms",
    "List connected social platforms, handles, and publishing/commenting capabilities.",
    {},
    async () => executeMcpTool(scopes, "list_connected_platforms", {}),
  );

  server.tool(
    "preview_reel",
    "Preview formatted titles, captions, hashtags, and warnings for each platform before publishing.",
    {
      title: z.string().optional(),
      description: z.string(),
      hashtags: z.array(z.string()).default([]),
      platforms: z.array(platformEnum).optional(),
      overrides: z
        .record(z.string(), z.record(z.string(), z.unknown()))
        .optional(),
    },
    async (args) => executeMcpTool(scopes, "preview_reel", args),
  );

  server.tool(
    "publish_reel",
    "Publish or schedule a 9:16 Reel video to connected platforms (defaults to connected primary platforms: YouTube Shorts, Instagram Reels, Facebook Reels; TikTok optional). Supports unified scheduled_at or per-platform scheduled_by_platform ISO timestamps and per-platform overrides (including hashtags).",
    {
      video_url: z.string().optional(),
      media_asset_id: z.string().optional(),
      filename: z.string().optional(),
      title: z.string().optional(),
      description: z.string(),
      hashtags: z.array(z.string()).default([]),
      platforms: z.array(platformEnum).optional(),
      overrides: z
        .record(z.string(), z.record(z.string(), z.unknown()))
        .optional(),
      scheduled_at: z.string().nullable().optional(),
      scheduled_by_platform: z
        .record(platformEnum, z.string().nullable())
        .optional(),
      first_comment: z
        .string()
        .max(2200)
        .optional()
        .describe("Comment posted on every platform once its video is live (pin it manually)."),
    },
    async (args) => executeMcpTool(scopes, "publish_reel", args),
  );

  server.tool(
    "get_post_status",
    "Check per-platform publish status for a post and complete any ready Instagram processing containers.",
    {
      post_id: z.string(),
    },
    async (args) => executeMcpTool(scopes, "get_post_status", args),
  );

  server.tool(
    "list_posts",
    "List recent YanuDashboard posts and live-fetched posts from connected platforms.",
    {
      include_remote: z.boolean().optional(),
    },
    async (args) => executeMcpTool(scopes, "list_posts", args),
  );

  server.tool(
    "list_comments",
    "List comments for a YanuDashboard post_id or an external (platform, remote_post_id) post.",
    {
      post_id: z.string().optional(),
      platform: platformEnum.optional(),
      remote_post_id: z.string().optional(),
    },
    async (args) => executeMcpTool(scopes, "list_comments", args),
  );

  server.tool(
    "post_comment",
    "Post a comment or reply on specified platforms for a YanuDashboard post_id or an external (platform, remote_post_id) post.",
    {
      post_id: z.string().optional(),
      platforms: z.array(platformEnum).optional(),
      platform: platformEnum.optional(),
      remote_post_id: z.string().optional(),
      text: z.string().min(1),
      parent_comment_id: z.string().optional(),
    },
    async (args) => executeMcpTool(scopes, "post_comment", args),
  );

  return server;
}
