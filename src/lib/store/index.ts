import { hasDatabase } from "@/lib/env";
import { LocalDemoStore } from "./local-demo";
import { PostgresStore } from "./postgres";
import type { YanuStore } from "./types";

let cachedStore: YanuStore | null = null;

export function getStore(): YanuStore {
  if (cachedStore) return cachedStore;
  cachedStore = hasDatabase() ? new PostgresStore() : new LocalDemoStore();
  return cachedStore;
}

export function setStoreForTesting(store: YanuStore | null): void {
  cachedStore = store;
}
