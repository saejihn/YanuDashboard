import { NextResponse } from "next/server";
import { requireOwnerSession } from "@/lib/auth";
import { getStore } from "@/lib/store";

export async function DELETE(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  if (!requireOwnerSession(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const { id } = await context.params;
  await getStore().revokeApiKey(id);
  return NextResponse.json({ ok: true });
}
