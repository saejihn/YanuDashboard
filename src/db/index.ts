import { neon } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-http";
import * as schema from "./schema";
import { getEnv } from "@/lib/env";

let cachedDb: ReturnType<typeof drizzle<typeof schema>> | null = null;

export function getDb() {
  const { databaseUrl } = getEnv();
  if (!databaseUrl) {
    throw new Error("DATABASE_URL is not configured");
  }
  if (!cachedDb) {
    const sql = neon(databaseUrl);
    cachedDb = drizzle(sql, { schema });
  }
  return cachedDb;
}
