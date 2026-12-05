import type { MetricValues } from "@/lib/store/types";

export interface GraphResult<T> {
  ok: boolean;
  status: number;
  data: T | null;
  errorCode?: number;
  errorMessage?: string;
}

/** Never throws: network failures come back as status 0. */
export async function graphFetch<T>(url: string, init?: RequestInit): Promise<GraphResult<T>> {
  try {
    const res = await fetch(url, init);
    const body = (await res.json().catch(() => null)) as
      | (T & { error?: { code?: number; message?: string } })
      | null;
    if (res.ok && !body?.error) return { ok: true, status: res.status, data: body };
    return {
      ok: false,
      status: res.status,
      data: null,
      errorCode: body?.error?.code,
      errorMessage: body?.error?.message,
    };
  } catch (err) {
    return { ok: false, status: 0, data: null, errorMessage: (err as Error).message };
  }
}

/** Missing permission or unusable token: show "reconnect", never treat as data. */
export function isPermissionError(r: GraphResult<unknown>): boolean {
  return r.status === 403 || [3, 10, 190, 200].includes(r.errorCode ?? -1);
}

/** Graph "object does not exist" (code 100). */
export function isNotFound(r: GraphResult<unknown>): boolean {
  return r.errorCode === 100;
}

export function graphErrorText(label: string, r: GraphResult<unknown>): string {
  return `${label} (${r.status})${r.errorMessage ? `: ${r.errorMessage}` : ""}`;
}

type InsightRow = {
  name: string;
  values?: Array<{ value?: number }>;
  total_value?: { value?: number };
};

/** Sum each insight row (daily values or total_value) into a name → number map. */
export function sumInsights(rows: InsightRow[] | undefined): Record<string, number> {
  const out: Record<string, number> = {};
  for (const row of rows ?? []) {
    const total =
      row.total_value?.value ??
      (row.values ?? []).reduce((acc, v) => acc + (typeof v.value === "number" ? v.value : 0), 0);
    out[row.name] = total;
  }
  return out;
}

export function pickMetrics(
  src: Record<string, number>,
  map: Partial<Record<keyof MetricValues, string>>,
): MetricValues {
  const out: MetricValues = {};
  for (const [key, name] of Object.entries(map) as Array<[keyof MetricValues, string]>) {
    if (typeof src[name] === "number") out[key] = src[name];
  }
  return out;
}
