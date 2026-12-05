// Pulls the human-readable reason out of Google/Meta error bodies so failed publishes are debuggable.
export async function describeApiError(label: string, res: Response): Promise<string> {
  const body = (await res.json().catch(() => null)) as {
    error?: string | { message?: string };
    error_description?: string;
  } | null;
  const err = body?.error;
  const detail =
    typeof err === "string" ? body?.error_description || err : err?.message;
  return `${label} (${res.status})${detail ? `: ${detail}` : ""}`;
}
