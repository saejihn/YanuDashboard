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

export function validatePublicVideoUrl(raw: string): string {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error("videoUrl must be a valid HTTPS URL");
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error("videoUrl must use http or https");
  }
  return parsed.toString();
}
