import { CheckId } from "@pigeon/contract";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vitest";

import {
  buildCheckUrl,
  formatEmailMessage,
  formatWebhookRequest,
  redactSecrets,
  truncateUtf8Bytes,
} from "./format.ts";
import type { NotificationCheckContext } from "./types.ts";

const NOW = "2026-11-27T21:00:00.000Z";
const SAMPLE_CHECK: NotificationCheckContext = {
  id: Schema.decodeUnknownSync(CheckId)("chk_nightly_backup"),
  name: "Nightly Postgres Backup",
  status: "down",
  lastPingAt: "2026-11-26T21:00:00.000Z",
  nextDeadlineAt: null,
  currentIncidentId: "inc_01",
};

const GenericPayloadSchema = Schema.fromJsonString(
  Schema.Struct({
    service: Schema.String,
    event: Schema.String,
    incidentId: Schema.NullOr(Schema.String),
    check: Schema.NullOr(
      Schema.Struct({
        id: Schema.String,
        url: Schema.NullOr(Schema.String),
      }),
    ),
  }),
);

const DiscordPayloadSchema = Schema.fromJsonString(
  Schema.Struct({
    content: Schema.String,
    embeds: Schema.Array(
      Schema.Struct({
        title: Schema.String,
        color: Schema.Number,
        url: Schema.optional(Schema.String),
      }),
    ),
  }),
);

const SlackPayloadSchema = Schema.fromJsonString(
  Schema.Struct({
    text: Schema.String,
    attachments: Schema.Array(
      Schema.Struct({
        color: Schema.String,
        title_link: Schema.optional(Schema.String),
        footer: Schema.String,
      }),
    ),
  }),
);

describe("notification formatters", () => {
  it("formats email messages with check details, link, exit code, and snippet", () => {
    const downEmail = formatEmailMessage({
      event: "down",
      occurredAt: NOW,
      check: SAMPLE_CHECK,
      publicUrl: "https://pigeon.example.com/",
    });
    expect(downEmail.subject).toBe("[Pigeon] DOWN: Nightly Postgres Backup");
    expect(downEmail.text).toContain("Event: DOWN");
    expect(downEmail.text).toContain("Check: Nightly Postgres Backup (chk_nightly_backup)");
    expect(downEmail.text).toContain("Last ping: 2026-11-26T21:00:00.000Z");
    expect(downEmail.text).toContain("Next deadline: N/A");
    expect(downEmail.text).toContain(
      "Check URL: https://pigeon.example.com/checks/chk_nightly_backup",
    );

    const failEmail = formatEmailMessage({
      event: "fail",
      occurredAt: NOW,
      check: SAMPLE_CHECK,
      exitCode: 2,
      pingSnippet: "pg_dump: connection refused",
    });
    expect(failEmail.subject).toBe("[Pigeon] FAIL: Nightly Postgres Backup (exit 2)");
    expect(failEmail.text).toContain("Exit code: 2");
    expect(failEmail.text).toContain("pg_dump: connection refused");
    expect(failEmail.text).not.toContain("Check URL:");

    const testEmail = formatEmailMessage({
      event: "test",
      occurredAt: NOW,
      check: null,
      channelName: "Ops Email",
      testMessage: "Checking delivery",
    });
    expect(testEmail.subject).toBe("[Pigeon] TEST: Test notification (Ops Email)");
    expect(testEmail.text).toContain("Checking delivery");
  });

  it("formats generic, discord, slack, and ntfy webhook payloads", () => {
    const input = {
      event: "recovery" as const,
      occurredAt: NOW,
      check: {
        ...SAMPLE_CHECK,
        status: "up" as const,
        nextDeadlineAt: "2026-11-28T21:00:00.000Z",
      },
      incidentId: "inc_01",
      publicUrl: "https://pigeon.example.com",
    };

    const generic = formatWebhookRequest("generic", input);
    expect(generic.headers["Content-Type"]).toBe("application/json");
    const genericBody = Schema.decodeUnknownSync(GenericPayloadSchema)(generic.body);
    expect(genericBody.service).toBe("pigeon");
    expect(genericBody.event).toBe("recovery");
    expect(genericBody.incidentId).toBe("inc_01");
    expect(genericBody.check?.id).toBe("chk_nightly_backup");
    expect(genericBody.check?.url).toBe("https://pigeon.example.com/checks/chk_nightly_backup");

    const discord = formatWebhookRequest("discord", input);
    expect(discord.headers["Content-Type"]).toBe("application/json");
    const discordBody = Schema.decodeUnknownSync(DiscordPayloadSchema)(discord.body);
    expect(discordBody.content).toBe("[Pigeon] RECOVERED: Nightly Postgres Backup");
    expect(discordBody.embeds).toHaveLength(1);
    expect(discordBody.embeds[0]?.color).toBe(0x16_a3_4a);
    expect(discordBody.embeds[0]?.url).toBe("https://pigeon.example.com/checks/chk_nightly_backup");

    const slack = formatWebhookRequest("slack", input);
    expect(slack.headers["Content-Type"]).toBe("application/json");
    const slackBody = Schema.decodeUnknownSync(SlackPayloadSchema)(slack.body);
    expect(slackBody.text).toContain("[Pigeon] RECOVERED: Nightly Postgres Backup");
    expect(slackBody.attachments[0]?.color).toBe("#16a34a");
    expect(slackBody.attachments[0]?.title_link).toBe(
      "https://pigeon.example.com/checks/chk_nightly_backup",
    );
    expect(slackBody.attachments[0]?.footer).toBe("Pigeon");

    const ntfy = formatWebhookRequest("ntfy", input);
    expect(ntfy.headers["Content-Type"]).toBe("text/plain; charset=utf-8");
    expect(ntfy.headers.Title).toBe("[Pigeon] RECOVERED: Nightly Postgres Backup");
    expect(ntfy.headers.Priority).toBe("default");
    expect(ntfy.headers.Tags).toBe("white_check_mark");
    expect(ntfy.headers.Click).toBe("https://pigeon.example.com/checks/chk_nightly_backup");
    expect(ntfy.body).toContain("Nightly Postgres Backup");
  });

  it("redacts secrets and truncates error text within UTF-8 byte limits", () => {
    const secretUrl = "https://discord.com/api/webhooks/123456/super-secret-token";
    const redacted = redactSecrets(`Failed POST ${secretUrl} with Bearer tok_secret`, [
      secretUrl,
      "tok_secret",
    ]);
    expect(redacted).toBe("Failed POST [REDACTED] with Bearer [REDACTED]");
    expect(redacted).not.toContain("super-secret-token");
    expect(redacted).not.toContain("tok_secret");

    const longEmoji = "🔥".repeat(800);
    const truncated = truncateUtf8Bytes(longEmoji, 2048);
    expect(new TextEncoder().encode(truncated).byteLength).toBeLessThanOrEqual(2048);
    expect(truncated.endsWith("…")).toBe(true);

    expect(buildCheckUrl("", "chk_1")).toBeNull();
    expect(buildCheckUrl("https://pigeon.example.com///", "chk_1")).toBe(
      "https://pigeon.example.com/checks/chk_1",
    );
  });
});
