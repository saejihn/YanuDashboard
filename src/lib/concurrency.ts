/** Maps with at most `limit` calls in flight; results keep the input order. */
export async function mapLimit<T, R>(items: readonly T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

const inFlight = new Map<string, Promise<unknown>>();

/**
 * Joins a run already in progress for `key` instead of starting another.
 * shortcut: per server instance only; parallel instances can still overlap (writes are upserts, so that is safe).
 */
export function runOnce<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const existing = inFlight.get(key);
  if (existing) return existing as Promise<T>;
  const run = fn().finally(() => inFlight.delete(key));
  inFlight.set(key, run);
  return run;
}
