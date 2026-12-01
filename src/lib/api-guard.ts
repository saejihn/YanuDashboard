import {
  ALL_API_SCOPES,
  extractBearerToken,
  requireOwnerSession,
  type ApiScope,
} from "@/lib/auth";
import { getStore } from "@/lib/store";

export type AuthResult =
  | {
      ok: true;
      actor: "owner" | "api_key";
      scopes: ApiScope[];
      apiKeyId?: string;
    }
  | {
      ok: false;
      status: 401 | 403;
      error: string;
    };

export async function authorizeRequest(
  req: Request,
  requiredScope?: ApiScope,
): Promise<AuthResult> {
  if (requireOwnerSession(req)) {
    return {
      ok: true,
      actor: "owner",
      scopes: [...ALL_API_SCOPES],
    };
  }

  const token = extractBearerToken(req);
  if (!token) {
    return {
      ok: false,
      status: 401,
      error: "Authentication required (owner session or Bearer API key).",
    };
  }

  const store = getStore();
  const key = await store.findActiveApiKeyByRaw(token);
  if (!key) {
    return {
      ok: false,
      status: 401,
      error: "Invalid or revoked API key.",
    };
  }

  if (requiredScope && !key.scopes.includes(requiredScope)) {
    return {
      ok: false,
      status: 403,
      error: `API key is missing required scope: ${requiredScope}`,
    };
  }

  await store.touchApiKey(key.id);
  return {
    ok: true,
    actor: "api_key",
    scopes: key.scopes,
    apiKeyId: key.id,
  };
}
