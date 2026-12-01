import { describe, expect, it } from "vitest";
import {
  decryptToken,
  encryptToken,
  generateApiKey,
  hashApiKey,
  verifyHashTimingSafe,
} from "@/lib/crypto";

const TEST_KEY =
  "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
const OTHER_KEY =
  "fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210";

describe("crypto", () => {
  it("encrypts and decrypts OAuth tokens round-trip with AES-256-GCM", () => {
    const encrypted = encryptToken("ya29.secret-oauth-token", TEST_KEY);
    expect(encrypted).not.toContain("ya29.secret-oauth-token");
    expect(encrypted.startsWith("v1:")).toBe(true);
    expect(decryptToken(encrypted, TEST_KEY)).toBe("ya29.secret-oauth-token");
  });

  it("produces unique ciphertexts for identical plaintexts", () => {
    const first = encryptToken("same-secret", TEST_KEY);
    const second = encryptToken("same-secret", TEST_KEY);
    expect(first).not.toBe(second);
    expect(decryptToken(first, TEST_KEY)).toBe("same-secret");
    expect(decryptToken(second, TEST_KEY)).toBe("same-secret");
  });

  it("throws on tampered ciphertext, wrong key, or invalid key length without leaking plaintext", () => {
    const encrypted = encryptToken("top-secret-token", TEST_KEY);
    expect(() => decryptToken(encrypted, OTHER_KEY)).toThrow();

    const parts = encrypted.split(":");
    parts[3] = parts[3].slice(0, -2) + (parts[3].endsWith("AA") ? "BB" : "AA");
    expect(() => decryptToken(parts.join(":"), TEST_KEY)).toThrow();

    expect(() => encryptToken("secret", "short-key")).toThrow();
    expect(() => decryptToken("invalid-format", TEST_KEY)).toThrow();
  });

  it("generates yanu_ prefixed API keys and verifies hashes timing-safely", () => {
    const { raw, prefix, hash } = generateApiKey();
    expect(raw.startsWith("yanu_")).toBe(true);
    expect(prefix).toBe(raw.slice(0, 12));
    expect(hash).toBe(hashApiKey(raw));
    expect(verifyHashTimingSafe(raw, hash)).toBe(true);
    expect(verifyHashTimingSafe(raw + "x", hash)).toBe(false);
  });
});
