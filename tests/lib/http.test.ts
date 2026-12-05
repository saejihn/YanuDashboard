import { describe, expect, it } from "vitest";
import { describeApiError } from "@/lib/platforms/http";

describe("describeApiError", () => {
  it("extracts Meta/Google nested error messages", async () => {
    const res = new Response(JSON.stringify({ error: { message: "(#10) Missing permission" } }), { status: 403 });
    expect(await describeApiError("IG failed", res)).toBe("IG failed (403): (#10) Missing permission");
  });
  it("extracts OAuth token-endpoint errors and tolerates non-JSON bodies", async () => {
    const oauth = new Response(JSON.stringify({ error: "invalid_grant", error_description: "Token expired" }), { status: 400 });
    expect(await describeApiError("Refresh", oauth)).toBe("Refresh (400): Token expired");
    expect(await describeApiError("Upload", new Response("oops", { status: 500 }))).toBe("Upload (500)");
  });
});
