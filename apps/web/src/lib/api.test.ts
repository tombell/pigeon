import { describe, expect, it, vi } from "vitest";

import { ApiCallError, createPigeonApi } from "./api.ts";
import { buildLoginRedirectUrl, getSafeNextPath } from "./auth.ts";
import { formatDurationMs, formatRelativeTime, formatSeconds } from "./format.ts";
import { matchRoute } from "./router.ts";

describe("web router, formatting, and API client wrapper", () => {
  it("matches all SPA routes cleanly", () => {
    expect(matchRoute("/")).toEqual({ kind: "overview" });
    expect(matchRoute("/checks/new")).toEqual({ kind: "check-new" });
    expect(matchRoute("/checks/chk_123")).toEqual({ kind: "check-detail", id: "chk_123" });
    expect(matchRoute("/checks/chk_123/edit")).toEqual({ kind: "check-edit", id: "chk_123" });
    expect(matchRoute("/channels")).toEqual({ kind: "channels" });
    expect(matchRoute("/login")).toEqual({ kind: "login" });
  });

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

    await expect(api.checks.list({ status: undefined, search: undefined })).rejects.toThrow(
      "Authentication required.",
    );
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

    await expect(api.checks.list({ status: undefined, search: undefined })).rejects.toMatchObject({
      tag: "InvalidResponse",
    });
  });
});
