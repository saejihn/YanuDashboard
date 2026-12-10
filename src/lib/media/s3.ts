import { randomUUID } from "node:crypto";
import { DeleteObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { getEnv, hasS3 } from "@/lib/env";

let cachedClient: S3Client | null = null;

function getS3Client(): S3Client {
  if (cachedClient) return cachedClient;
  const { s3 } = getEnv();
  cachedClient = new S3Client({
    region: s3.region || "auto",
    endpoint: s3.endpoint || undefined,
    // Custom endpoints (Neon, R2) need bucket-in-path; Neon's TLS cert has no per-bucket subdomain.
    forcePathStyle: Boolean(s3.endpoint),
    credentials: {
      accessKeyId: s3.accessKeyId,
      secretAccessKey: s3.secretAccessKey,
    },
  });
  return cachedClient;
}

function sanitizeFilename(name: string): string {
  return name.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 120) || "reel.mp4";
}

export interface PresignedUploadResult {
  mode: "s3" | "demo";
  storageKey: string | null;
  uploadUrl: string | null;
  publicUrl: string;
  expiresInSec: number;
}

export async function createPresignedUpload(input: {
  filename: string;
  mimeType: string;
  sizeBytes: number;
}): Promise<PresignedUploadResult> {
  const safeName = sanitizeFilename(input.filename);
  const storageKey = `reels/${Date.now()}-${randomUUID().slice(0, 8)}-${safeName}`;

  if (!hasS3()) {
    // Zero-cloud demo mode fallback: return a sample playable Reel URL without requiring an S3 bucket
    return {
      mode: "demo",
      storageKey: null,
      uploadUrl: null,
      publicUrl:
        "https://storage.googleapis.com/gtv-videos-bucket/sample/ForBiggerEscapes.mp4",
      expiresInSec: 900,
    };
  }

  const { s3 } = getEnv();
  const client = getS3Client();
  const command = new PutObjectCommand({
    Bucket: s3.bucket,
    Key: storageKey,
    ContentType: input.mimeType || "video/mp4",
    ContentLength: input.sizeBytes > 0 ? input.sizeBytes : undefined,
  });

  const uploadUrl = await getSignedUrl(client, command, { expiresIn: 900 });
  const publicUrl = `${s3.publicBaseUrl}/${storageKey}`;

  return {
    mode: "s3",
    storageKey,
    uploadUrl,
    publicUrl,
    expiresInSec: 900,
  };
}

export async function deleteStagedMedia(storageKey: string): Promise<void> {
  if (!storageKey || !hasS3()) return;
  const { s3 } = getEnv();
  const client = getS3Client();
  await client.send(
    new DeleteObjectCommand({
      Bucket: s3.bucket,
      Key: storageKey,
    }),
  );
}

/** Storage keys createPresignedUpload issues; anything else could point cleanup at another file. */
export const STAGED_KEY_PATTERN = /^reels\/\d+-[0-9a-f]{8}-[A-Za-z0-9._-]{1,120}$/;

function isPrivateHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) {
    return true;
  }
  if (host.includes(":")) {
    // IPv6 literal: loopback, unspecified, unique-local, link-local, IPv4-mapped
    return host === "::1" || host === "::" || /^f[cd]/.test(host) || /^fe[89ab]/.test(host) || host.startsWith("::ffff:");
  }
  const m = host.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (!m) return false;
  const [a, b] = [Number(m[1]), Number(m[2])];
  return (
    a === 0 || a === 10 || a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168)
  );
}

// shortcut: checks the URL text only, not what the hostname resolves to (DNS rebinding); resolve-and-pin if keys are ever shared with untrusted parties.
export function validatePublicVideoUrl(raw: string): string {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error("videoUrl must be a valid HTTPS URL");
  }
  if (parsed.protocol !== "https:") {
    throw new Error("videoUrl must use https");
  }
  if (isPrivateHost(parsed.hostname)) {
    throw new Error("videoUrl must point to a public host");
  }
  return parsed.toString();
}
