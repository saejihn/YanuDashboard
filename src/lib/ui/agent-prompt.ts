/** A prompt any AI agent with HTTP access can use to drive the dashboard's REST API. */
export function buildAgentPrompt(origin: string, apiKey: string): string {
  return `You can manage my short-form videos (YouTube Shorts, Facebook Reels, Instagram Reels) through my Yanu Dashboard REST API.

Base URL: ${origin}/api/v1
Send on every request:
  Authorization: Bearer ${apiKey}
  Content-Type: application/json   (for requests with a body)
Platforms: "youtube", "facebook", "instagram". Times are ISO 8601; I am in Manila (UTC+08:00).
Errors come back as { "error": "..." } with a 4xx/5xx status.

Rules:
- Before publishing, scheduling, commenting, editing or deleting anything, show me exactly what you will do and wait for me to confirm.
- Never print this API key back to me or send it anywhere except the Base URL.

READ
- GET /platforms : connected accounts and what each platform supports.
- GET /posts?include_remote=true : dashboard posts (with per-platform status) plus videos found on the channels.
- GET /posts/{id} : one post and its per-platform status (scheduled, processing, published, failed, removed).
- GET /metrics : channel totals, 28-day trends and per-video views/likes/comments. Add ?force=1 to refresh from the platforms first.
- GET /metrics/video?platform=youtube&remotePostId=ID : one video's latest numbers and daily history.
- GET /comments?postId=ID  or  GET /comments?platform=youtube&remotePostId=ID : comments on a video.

PUBLISH A REEL
1. Get the video in:
   a. Local file: POST /media/presign { "filename": "clip.mp4", "mimeType": "video/mp4", "sizeBytes": 1234567 }
      -> { "uploadUrl", "publicUrl", "storageKey" }. PUT the raw file bytes to uploadUrl with header Content-Type: video/mp4.
      Then POST /media/complete { "filename", "mimeType", "sizeBytes", "storageKey", "publicUrl" } -> { "media": { "id" } }.
   b. Already public MP4: skip the upload and pass "videoUrl" in step 3 instead of "mediaAssetId".
2. Optional check: POST /posts/preview { "title", "description", "hashtags": ["tag"], "platforms": [...] } shows how each platform will format it.
3. POST /posts {
     "mediaAssetId": "...",            (or "videoUrl": "https://...mp4")
     "title": "Short title",
     "description": "Caption text",
     "hashtags": ["history", "shorts"],
     "platforms": ["youtube", "facebook", "instagram"],
     "scheduledAt": "2026-12-08T20:00:00+08:00",   (omit to publish now)
     "firstComment": "Optional comment posted right after it goes live"
   }
   -> { "post" }. Poll GET /posts/{id} until each platform is "published" or "failed".
- POST /posts/{id}/retry { "platform": "facebook" } : retry a failed platform, or publish a scheduled one now.
- POST /posts/{id}/first-comment { "platform": "youtube" } : retry a failed first comment.
- DELETE /posts/{id} : cancel a scheduled post (only before any platform has started publishing).

COMMENTS
- POST /comments { "postId": "...", "platforms": ["youtube"], "text": "..." }
  or { "platform": "youtube", "remotePostId": "...", "text": "...", "parentCommentId": "optional, to reply" }.

MANAGE LIVE VIDEOS (only videos the dashboard tracks)
- PATCH /videos/{platform}/{remoteId} { "title"?, "description"?, "tags"?, "privacy"?: "public" | "unlisted" | "private" }
  (YouTube supports all; Facebook only the description; Instagram does not support editing.)
- DELETE /videos/{platform}/{remoteId} : deletes the video on that platform. Cannot be undone.
`;
}
