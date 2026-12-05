export interface AppEnv {
  appUrl: string;
  ownerPassword: string;
  sessionSecret: string;
  tokenEncryptionKey: string;
  cronSecret: string;
  demoMode: boolean;
  databaseUrl: string;
  s3: {
    endpoint: string;
    region: string;
    bucket: string;
    accessKeyId: string;
    secretAccessKey: string;
    publicBaseUrl: string;
  };
  google: {
    clientId: string;
    clientSecret: string;
  };
  meta: {
    appId: string;
    appSecret: string;
    configId: string;
  };
  tiktok: {
    clientKey: string;
    clientSecret: string;
  };
}

const DEFAULT_DEV_ENCRYPTION_KEY =
  "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
const DEFAULT_DEV_SESSION_SECRET =
  "yanu-local-dev-session-secret-replace-in-production";

export function getEnv(): AppEnv {
  const databaseUrl = process.env.DATABASE_URL?.trim() ?? "";
  const demoFlag = process.env.DEMO_MODE?.trim().toLowerCase();
  const demoMode =
    demoFlag === "true" || (demoFlag !== "false" && databaseUrl.length === 0);

  return {
    appUrl: (process.env.NEXT_PUBLIC_APP_URL?.trim() || "http://localhost:3000").replace(/\/+$/, ""),
    ownerPassword: process.env.OWNER_PASSWORD?.trim() || "changeme-local-dev",
    sessionSecret:
      process.env.SESSION_SECRET?.trim() || DEFAULT_DEV_SESSION_SECRET,
    tokenEncryptionKey:
      process.env.TOKEN_ENCRYPTION_KEY?.trim() || DEFAULT_DEV_ENCRYPTION_KEY,
    cronSecret: process.env.CRON_SECRET?.trim() ?? "",
    demoMode,
    databaseUrl,
    s3: {
      endpoint: (process.env.S3_ENDPOINT || process.env.AWS_ENDPOINT_URL_S3)?.trim() ?? "",
      region: (process.env.S3_REGION || process.env.AWS_REGION)?.trim() || "auto",
      bucket: process.env.S3_BUCKET?.trim() ?? "",
      accessKeyId: (process.env.S3_ACCESS_KEY_ID || process.env.AWS_ACCESS_KEY_ID)?.trim() ?? "",
      secretAccessKey: (process.env.S3_SECRET_ACCESS_KEY || process.env.AWS_SECRET_ACCESS_KEY)?.trim() ?? "",
      publicBaseUrl: (process.env.S3_PUBLIC_BASE_URL?.trim() ?? "").replace(/\/+$/, ""),
    },
    google: {
      clientId: process.env.GOOGLE_CLIENT_ID?.trim() ?? "",
      clientSecret: process.env.GOOGLE_CLIENT_SECRET?.trim() ?? "",
    },
    meta: {
      appId: process.env.META_APP_ID?.trim() ?? "",
      appSecret: process.env.META_APP_SECRET?.trim() ?? "",
      configId: process.env.META_CONFIG_ID?.trim() ?? "",
    },
    tiktok: {
      clientKey: process.env.TIKTOK_CLIENT_KEY?.trim() ?? "",
      clientSecret: process.env.TIKTOK_CLIENT_SECRET?.trim() ?? "",
    },
  };
}

export function isDemoMode(): boolean {
  return getEnv().demoMode;
}

export function hasDatabase(): boolean {
  return getEnv().databaseUrl.length > 0;
}

export function hasS3(): boolean {
  const { s3 } = getEnv();
  return Boolean(
    s3.bucket && s3.accessKeyId && s3.secretAccessKey && s3.publicBaseUrl,
  );
}
