import { describe, expect, it, vi } from "vitest";

import { ApiCallError, createPigeonApi } from "./api.ts";
import {
  buildLoginRedirectUrl,
  fetchAuthSession,
  getSafeNextPath,
  logoutSession,
  submitPasswordLogin,
} from "./auth.ts";
import { formatDurationMs, formatRelativeTime, formatSeconds } from "./format.ts";

describe("web formatting and API client", () => {
  it("sanitizes next paths and builds login redirect URLs", () => {
    expect(getSafeNextPath("?next=/checks/chk_1")).toBe("/checks/chk_1");
    expect(getSafeNextPath("?next=https://evil.example")).toBe("/");
    expect(getSafeNextPath("?next=//evil.example")).toBe("/");
    expect(buildLoginRedirectUrl("/checks/chk_1", "")).toBe("/login?next=%2Fchecks%2Fchk_1");
    expect(buildLoginRedirectUrl("/", "")).toBe("/login");
  });

  it("formats durations and relative times", () => {
    expect(formatSeconds(900)).toBe("15m");
    expect(formatSeconds(3660)).toBe("1h 1m");
    expect(formatDurationMs(420)).toBe("420ms");
    expect(formatDurationMs(3250)).toBe("3.3s");
    expect(formatDurationMs(null)).toBe("—");

    const now = new Date("2026-11-27T12:00:00.000Z");
    expect(formatRelativeTime("2026-11-27T11:55:00.000Z", now)).toBe("5m ago");
    expect(formatRelativeTime("2026-11-27T13:00:00.000Z", now)).toBe("in 1h");
    expect(formatRelativeTime(null, now)).toBe("Never");
  });

  it("invokes onUnauthorized when the API responds 401", async () => {
    const onUnauthorized = vi.fn();
    const api = createPigeonApi({
      baseUrl: "https://pigeon.example.com",
      fetch: async () =>
        Response.json(
          { _tag: "Unauthorized", message: "Authentication required." },
          { status: 401 },
        ),
      onUnauthorized,
    });

    await expect(
      api.checks.list({ status: undefined, search: undefined, tag: undefined }),
    ).rejects.toThrow("Authentication required.");
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
  });

  it("reports validation issues and the invalid schedule field from error responses", async () => {
    const api = createPigeonApi({
      baseUrl: "https://pigeon.example.com",
      fetch: async () =>
        Response.json(
          { _tag: "InvalidSchedule", message: "Unknown IANA timezone", field: "timezone" },
          { status: 400 },
        ),
    });

    const error = await api.checks
      .previewSchedule({
        schedule: {
          scheduleType: "cron",
          cronExpr: "0 3 * * *",
          timezone: "Mars",
          graceSeconds: 60,
        },
      })
      .catch((error_: unknown) => error_);

    expect(error).toBeInstanceOf(ApiCallError);
    expect(error).toMatchObject({ tag: "InvalidSchedule", field: "timezone", status: 400 });
  });

  it("rejects responses that do not match the expected shape", async () => {
    const api = createPigeonApi({
      baseUrl: "https://pigeon.example.com",
      fetch: async () => Response.json({ checks: [{ id: "chk_1" }] }),
    });

    await expect(
      api.checks.list({ status: undefined, search: undefined, tag: undefined }),
    ).rejects.toMatchObject({
      tag: "InvalidResponse",
    });
  });

  it("passes tag filter to GET /api/checks", async () => {
    const requestedUrls: Array<string> = [];
    const api = createPigeonApi({
      baseUrl: "https://pigeon.example.com",
      fetch: async (input) => {
        requestedUrls.push(String(input));
        return Response.json({ checks: [] });
      },
    });

    await api.checks.list({ status: "down", search: "pg", tag: "backup" });
    expect(requestedUrls).toEqual([
      "https://pigeon.example.com/api/checks?status=down&search=pg&tag=backup",
    ]);
  });

  it("prefixes auth client endpoints with the configured API base URL", async () => {
    const calls: Array<string> = [];
    const fetchMock = vi.fn<typeof globalThis.fetch>(async (input) => {
      const url = typeof input === "string" ? input : "url" in input ? input.url : input.toString();
      calls.push(url);
      if (url.endsWith("/api/auth/session")) {
        return Response.json({ authenticated: true, mode: "password" });
      }
      return Response.json({ authenticated: true });
    });
    const assignMock = vi.fn();

    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal("window", { location: { assign: assignMock } });

    try {
      const session = await fetchAuthSession("https://api.pigeon.example/");
      expect(session).toEqual({ authenticated: true, mode: "password" });

      const loginResult = await submitPasswordLogin("secret", "https://api.pigeon.example");
      expect(loginResult).toEqual({ ok: true });

      await logoutSession("https://api.pigeon.example/");
      expect(assignMock).toHaveBeenCalledWith("/login");

      expect(calls).toEqual([
        "https://api.pigeon.example/api/auth/session",
        "https://api.pigeon.example/api/auth/login",
        "https://api.pigeon.example/api/auth/logout",
      ]);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
