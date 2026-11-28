import { describe, expect, it } from "vitest";

import type { Check } from "./schemas.ts";
import {
  buildCrontabSnippet,
  buildCurlCommand,
  buildCurlWithLogsSnippet,
  buildPingUrls,
  buildSystemdSnippet,
} from "./snippets.ts";

const sampleCronCheck: Check = {
  id: "chk_1",
  pingKey: "abc12345xyz",
  name: "Nightly Postgres Backup",
  description: null,
  tags: ["backups"],
  schedule: {
    scheduleType: "cron",
    cronExpr: "0 3 * * *",
    timezone: "Europe/London",
    graceSeconds: 600,
  },
  status: "up",
  lastPingAt: "2026-11-27T03:00:00.000Z",
  lastStartAt: null,
  nextDeadlineAt: "2026-11-28T03:00:00.000Z",
  channelIds: [],
  createdAt: "2026-11-20T00:00:00.000Z",
  updatedAt: "2026-11-27T03:00:00.000Z",
};

describe("integration snippet builders", () => {
  it("constructs public ping URLs", () => {
    const urls = buildPingUrls("https://pigeon.example.com", "abc12345xyz");
    expect(urls.success).toBe("https://pigeon.example.com/ping/abc12345xyz");
    expect(urls.start).toBe("https://pigeon.example.com/ping/abc12345xyz/start");
    expect(urls.fail).toBe("https://pigeon.example.com/ping/abc12345xyz/fail");
    expect(urls.exitCodeTemplate).toBe("https://pigeon.example.com/ping/abc12345xyz/$?");
    expect(buildPingUrls("https://pigeon.example.com/", "abc12345xyz").success).toBe(
      "https://pigeon.example.com/ping/abc12345xyz",
    );
  });

  it("builds curl commands for success, start, and fail variants", () => {
    expect(buildCurlCommand("https://pigeon.example.com", "abc12345xyz", "success")).toContain(
      "https://pigeon.example.com/ping/abc12345xyz",
    );
    expect(buildCurlCommand("https://pigeon.example.com", "abc12345xyz", "start")).toContain(
      "https://pigeon.example.com/ping/abc12345xyz/start",
    );
    expect(buildCurlCommand("https://pigeon.example.com", "abc12345xyz", "fail")).toContain(
      "https://pigeon.example.com/ping/abc12345xyz/fail",
    );

    const withLogs = buildCurlWithLogsSnippet("https://pigeon.example.com", "abc12345xyz");
    expect(withLogs).toContain("--data-binary @-");
    expect(withLogs).toContain("tail -c 10240");
  });

  it("builds crontab and systemd snippets with check schedule and timezone", () => {
    const crontab = buildCrontabSnippet("https://pigeon.example.com", sampleCronCheck);
    expect(crontab).toContain("CRON_TZ=Europe/London");
    expect(crontab).toContain("0 3 * * *");
    expect(crontab).toContain("https://pigeon.example.com/ping/abc12345xyz");

    const systemd = buildSystemdSnippet("https://pigeon.example.com", sampleCronCheck);
    expect(systemd).toContain("nightly-postgres-backup.service");
    expect(systemd).toContain("nightly-postgres-backup.timer");
    expect(systemd).toContain("ExecStartPre=-/usr/bin/curl");
    expect(systemd).toContain("ExecStartPost=/usr/bin/curl");
  });
});
