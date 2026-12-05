import { NextResponse } from "next/server";
import { authorizeRequest } from "@/lib/api-guard";
import { getStore } from "@/lib/store";

/** Deletes dashboard records of videos that were removed on every platform. */
export async function POST(req: Request) {
  const auth = await authorizeRequest(req, "posts:write");
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }
  const cleared = await getStore().clearRemoved();
  return NextResponse.json({ ok: true, cleared });
}
