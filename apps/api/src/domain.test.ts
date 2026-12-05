import { describe, expect, it } from "vitest";

import { pigeonHostname, pigeonPublicUrl } from "./domain.ts";

describe("Pigeon custom domain", () => {
  it("uses the same canonical hostname for routing and alert links", () => {
    const domain = "  BÜCHER.Example.com/  ";
    expect(pigeonHostname(domain)).toBe("xn--bcher-kva.example.com");
    expect(pigeonPublicUrl("", domain)).toBe("https://xn--bcher-kva.example.com");
    expect(pigeonPublicUrl("  https://alerts.example.org/pigeon  ", domain)).toBe(
      "https://alerts.example.org/pigeon",
    );
  });

  it("allows deployments without a custom domain", () => {
    expect(pigeonHostname("   ")).toBeUndefined();
    expect(pigeonPublicUrl("", "")).toBeNull();
  });

  it.each([
    "example.com:443",
    "example.com?",
    "example.com#",
    "example.com.",
    "example.com/path",
    "user@example.com",
    "203.0.113.42",
    "[2001:db8::42]",
    String.raw`example.com\path`,
  ])("rejects %s as a custom DNS hostname", (domain) => {
    expect(() => pigeonHostname(domain)).toThrow("PIGEON_DOMAIN");
  });
});
