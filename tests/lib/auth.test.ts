import { describe, expect, it } from "vitest";
import {
  OWNER_SESSION_COOKIE,
  createOwnerSessionCookieValue,
  extractBearerToken,
  requireOwnerSession,
  verifyOwnerPassword,
  verifyOwnerSessionCookieValue,
} from "@/lib/auth";

const TEST_SECRET = "test-session-secret-at-least-32-chars-long";

describe("auth", () => {
  it("creates and verifies signed owner session cookies and rejects tampering", () => {
    const value = createOwnerSessionCookieValue(TEST_SECRET);
    expect(verifyOwnerSessionCookieValue(value, TEST_SECRET)).toBe(true);
    expect(verifyOwnerSessionCookieValue(value + "x", TEST_SECRET)).toBe(false);
    expect(verifyOwnerSessionCookieValue(value, "different-secret-32-chars-minimum")).toBe(false);
    expect(verifyOwnerSessionCookieValue(undefined, TEST_SECRET)).toBe(false);
  });

  it("reads owner session cookie from Request headers", () => {
    const value = createOwnerSessionCookieValue(TEST_SECRET);
    const req = new Request("http://localhost:3000/api/v1/posts", {
      headers: { cookie: `other=1; ${OWNER_SESSION_COOKIE}=${value}` },
    });
    expect(requireOwnerSession(req, TEST_SECRET)).toBe(true);

    const badReq = new Request("http://localhost:3000/api/v1/posts");
    expect(requireOwnerSession(badReq, TEST_SECRET)).toBe(false);
  });

  it("verifies owner password timing-safely", () => {
    expect(verifyOwnerPassword("my-pass", "my-pass")).toBe(true);
    expect(verifyOwnerPassword("my-pas", "my-pass")).toBe(false);
    expect(verifyOwnerPassword("", "my-pass")).toBe(false);
  });

  it("extracts bearer token from Authorization header", () => {
    const req = new Request("http://localhost:3000/api/mcp", {
      headers: { authorization: "Bearer yanu_abc123" },
    });
    expect(extractBearerToken(req)).toBe("yanu_abc123");

    const none = new Request("http://localhost:3000/api/mcp");
    expect(extractBearerToken(none)).toBeNull();
  });
});
