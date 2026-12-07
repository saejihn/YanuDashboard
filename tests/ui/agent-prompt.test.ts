import { describe, expect, it } from "vitest";
import { buildAgentPrompt } from "@/lib/ui/agent-prompt";

describe("buildAgentPrompt", () => {
  const prompt = buildAgentPrompt("https://lupus-firestar.vercel.app", "yanu_abc");

  it("carries the base URL and the key as a Bearer header", () => {
    expect(prompt).toContain("Base URL: https://lupus-firestar.vercel.app/api/v1");
    expect(prompt).toContain("Authorization: Bearer yanu_abc");
  });

  it("documents the upload, publish, comment and metrics endpoints", () => {
    for (const route of [
      "POST /media/presign",
      "POST /media/complete",
      "POST /posts",
      "DELETE /posts/{id}",
      "GET /comments",
      "POST /comments",
      "GET /metrics",
      "PATCH /videos/{platform}/{remoteId}",
    ]) {
      expect(prompt).toContain(route);
    }
  });

  it("tells the agent to confirm before anything public or destructive", () => {
    expect(prompt).toMatch(/confirm/i);
  });
});
