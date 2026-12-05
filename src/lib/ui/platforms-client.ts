/** Browser-side loader for GET /api/v1/platforms: the shell and the page share one request. */
const TTL_MS = 10_000;
let cached: { at: number; data: Promise<unknown | null> } | null = null;

export function fetchPlatforms<T = unknown>(opts: { fresh?: boolean } = {}): Promise<{ platforms?: T[] } | null> {
  if (opts.fresh || !cached || Date.now() - cached.at > TTL_MS) {
    const data = fetch("/api/v1/platforms")
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null);
    cached = { at: Date.now(), data };
    // Don't keep a failed answer around.
    void data.then((d) => {
      if (d === null && cached?.data === data) cached = null;
    });
  }
  return cached.data as Promise<{ platforms?: T[] } | null>;
}
