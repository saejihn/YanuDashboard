import { NextResponse } from "next/server";
import { requireOwnerSession } from "@/lib/auth";
import { hasDatabase, hasS3, isDemoMode } from "@/lib/env";

export async function GET(req: Request) {
  return NextResponse.json({
    authenticated: requireOwnerSession(req),
    demoMode: isDemoMode(),
    hasDatabase: hasDatabase(),
    hasS3: hasS3(),
  });
}
