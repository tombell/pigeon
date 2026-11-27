import type { NotificationEvent, WebhookPreset } from "@pigeon/contract";
import { SERVICE_NAME } from "@pigeon/core";

import type { GenericWebhookPayload, NotificationCheckContext } from "./types.ts";

export const MAX_NOTIFICATION_ERROR_BYTES = 2048;
export const MAX_PING_SNIPPET_CHARS = 500;

export interface FormatMessageInput {
  readonly event: NotificationEvent;
  readonly occurredAt: string;
  readonly check: NotificationCheckContext | null;
  readonly channelName?: string;
  readonly incidentId?: string | null;
  readonly exitCode?: number | null;
  readonly pingSnippet?: string | null;
  readonly testMessage?: string | null;
  readonly publicUrl?: string | null;
}

export interface FormattedEmailMessage {
  readonly subject: string;
  readonly text: string;
}

export interface FormattedWebhookRequest {
  readonly headers: Record<string, string>;
  readonly body: string;
}

const EVENT_LABELS: Record<NotificationEvent, string> = {
  down: "DOWN",
  fail: "FAIL",
  recovery: "RECOVERED",
  test: "TEST",
};

const DISCORD_COLORS: Record<NotificationEvent, number> = {
  down: 0xdc_26_26,
  fail: 0xea_58_0c,
  recovery: 0x16_a3_4a,
  test: 0x25_63_eb,
};

const SLACK_COLORS: Record<NotificationEvent, string> = {
  down: "#dc2626",
  fail: "#ea580c",
  recovery: "#16a34a",
  test: "#2563eb",
};

const NTFY_PRIORITIES: Record<NotificationEvent, string> = {
  down: "urgent",
  fail: "high",
  recovery: "default",
  test: "low",
};

const NTFY_TAGS: Record<NotificationEvent, string> = {
  down: "rotating_light",
  fail: "x",
  recovery: "white_check_mark",
  test: "bell",
};

/**
 * Build a direct dashboard link for a check when a public base URL is configured.
 */
export const buildCheckUrl = (
  publicUrl: string | null | undefined,
  checkId: string | null | undefined,
): string | null => {
  if (!publicUrl || !checkId) {
    return null;
  }
  const normalized = publicUrl.trim().replace(/\/+$/, "");
  if (normalized.length === 0) {
    return null;
  }
  return `${normalized}/checks/${encodeURIComponent(checkId)}`;
};

/**
 * Truncate a string to a maximum character count, appending an ellipsis when clipped.
 */
export const truncateSnippet = (
  value: string | null | undefined,
  maxChars: number = MAX_PING_SNIPPET_CHARS,
): string | null => {
  if (!value) {
    return null;
  }
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return null;
  }
  if (trimmed.length <= maxChars) {
    return trimmed;
  }
  return `${trimmed.slice(0, Math.max(0, maxChars - 1))}…`;
};

/**
 * Redact sensitive strings (such as webhook URLs or secret header values) from
 * error messages before persisting or logging them.
 */
export const redactSecrets = (
  text: string,
  secrets: ReadonlyArray<string | null | undefined>,
): string => {
  let sanitized = text;
  for (const secret of secrets) {
    if (secret && secret.length > 0) {
      sanitized = sanitized.replaceAll(secret, "[REDACTED]");
    }
  }
  return sanitized;
};

/**
 * Truncate an error message to fit within the `notifications.error` UTF-8 byte limit.
 */
export const truncateUtf8Bytes = (
  text: string,
  maxBytes: number = MAX_NOTIFICATION_ERROR_BYTES,
): string => {
  const encoder = new TextEncoder();
  const encoded = encoder.encode(text);
  if (encoded.byteLength <= maxBytes) {
    return text;
  }

  const ellipsis = "…";
  const ellipsisBytes = encoder.encode(ellipsis).byteLength;
  const budget = Math.max(0, maxBytes - ellipsisBytes);

  let end = Math.min(text.length, budget);
  let candidate = text.slice(0, end);
  while (encoder.encode(candidate).byteLength > budget && end > 0) {
    end -= 1;
    candidate = text.slice(0, end);
  }
  // Avoid splitting a surrogate pair at the truncation boundary.
  const lastCodeUnit = candidate.charCodeAt(candidate.length - 1);
  if (lastCodeUnit >= 0xd8_00 && lastCodeUnit <= 0xdb_ff) {
    candidate = candidate.slice(0, -1);
  }
  return `${candidate}${ellipsis}`;
};

const stripHeaderNewlines = (value: string): string => value.replaceAll(/[\r\n]+/g, " ").trim();

export const buildEventTitle = (input: FormatMessageInput): string => {
  const label = EVENT_LABELS[input.event];
  if (input.check) {
    if (input.event === "fail" && input.exitCode !== null && input.exitCode !== undefined) {
      return `[Pigeon] ${label}: ${input.check.name} (exit ${input.exitCode})`;
    }
    return `[Pigeon] ${label}: ${input.check.name}`;
  }
  const target = input.channelName ? ` (${input.channelName})` : "";
  return `[Pigeon] ${label}: Test notification${target}`;
};

export const buildEventSummary = (input: FormatMessageInput): string => {
  if (input.event === "test") {
    if (input.testMessage && input.testMessage.trim().length > 0) {
      return input.testMessage.trim();
    }
    if (input.check) {
      return `Test notification for check "${input.check.name}".`;
    }
    return `Test notification from Pigeon${input.channelName ? ` for channel "${input.channelName}"` : ""}.`;
  }

  const checkName = input.check?.name ?? "Unknown check";
  switch (input.event) {
    case "down":
      return `Check "${checkName}" missed its expected deadline and is now DOWN.`;
    case "fail":
      return input.exitCode !== null && input.exitCode !== undefined
        ? `Check "${checkName}" reported an explicit failure (exit code ${input.exitCode}).`
        : `Check "${checkName}" reported an explicit failure.`;
    case "recovery":
      return `Check "${checkName}" has recovered and is UP again.`;
  }
};

/**
 * Format a short, useful plain-text alert email for Cloudflare Email Sending.
 */
export const formatEmailMessage = (input: FormatMessageInput): FormattedEmailMessage => {
  const subject = buildEventTitle(input);
  const summary = buildEventSummary(input);
  const checkUrl = buildCheckUrl(input.publicUrl, input.check?.id);
  const snippet = truncateSnippet(input.pingSnippet);

  const lines: Array<string> = [summary, ""];

  lines.push(`Event: ${EVENT_LABELS[input.event]}`);
  if (input.check) {
    lines.push(
      `Check: ${input.check.name} (${input.check.id})`,
      `Status: ${input.check.status}`,
      `Last ping: ${input.check.lastPingAt ?? "Never"}`,
      `Next deadline: ${input.check.nextDeadlineAt ?? "N/A"}`,
    );
  }
  if (input.exitCode !== null && input.exitCode !== undefined) {
    lines.push(`Exit code: ${input.exitCode}`);
  }
  lines.push(`Occurred at: ${input.occurredAt}`);
  if (checkUrl) {
    lines.push(`Check URL: ${checkUrl}`);
  }
  if (snippet) {
    lines.push("", "Ping snippet:", snippet);
  }

  return {
    subject,
    text: lines.join("\n"),
  };
};

/**
 * Build the documented generic JSON webhook payload.
 */
export const buildGenericWebhookPayload = (input: FormatMessageInput): GenericWebhookPayload => {
  const checkUrl = buildCheckUrl(input.publicUrl, input.check?.id);
  return {
    service: SERVICE_NAME,
    event: input.event,
    occurredAt: input.occurredAt,
    message: buildEventSummary(input),
    check: input.check
      ? {
          id: input.check.id,
          name: input.check.name,
          status: input.check.status,
          lastPingAt: input.check.lastPingAt,
          nextDeadlineAt: input.check.nextDeadlineAt,
          url: checkUrl,
        }
      : null,
    incidentId: input.incidentId ?? null,
    exitCode: input.exitCode ?? null,
    pingSnippet: truncateSnippet(input.pingSnippet),
  };
};

interface DiscordEmbedField {
  readonly name: string;
  readonly value: string;
  readonly inline?: boolean;
}

interface DiscordEmbed {
  readonly title: string;
  readonly description: string;
  readonly color: number;
  readonly timestamp: string;
  readonly fields: ReadonlyArray<DiscordEmbedField>;
  readonly url?: string;
}

const formatDiscordWebhook = (input: FormatMessageInput): FormattedWebhookRequest => {
  const title = buildEventTitle(input);
  const summary = buildEventSummary(input);
  const checkUrl = buildCheckUrl(input.publicUrl, input.check?.id);
  const snippet = truncateSnippet(input.pingSnippet);

  const fields: Array<DiscordEmbedField> = [];
  if (input.check) {
    fields.push(
      { name: "Status", value: input.check.status, inline: true },
      { name: "Last ping", value: input.check.lastPingAt ?? "Never", inline: true },
      { name: "Next deadline", value: input.check.nextDeadlineAt ?? "N/A", inline: true },
    );
  }
  if (input.exitCode !== null && input.exitCode !== undefined) {
    fields.push({ name: "Exit code", value: String(input.exitCode), inline: true });
  }
  if (snippet) {
    fields.push({ name: "Ping snippet", value: `\`\`\`\n${snippet}\n\`\`\`` });
  }

  const embed: DiscordEmbed = checkUrl
    ? {
        title,
        description: summary,
        color: DISCORD_COLORS[input.event],
        timestamp: input.occurredAt,
        fields,
        url: checkUrl,
      }
    : {
        title,
        description: summary,
        color: DISCORD_COLORS[input.event],
        timestamp: input.occurredAt,
        fields,
      };

  return {
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      content: title,
      embeds: [embed],
    }),
  };
};

interface SlackAttachmentField {
  readonly title: string;
  readonly value: string;
  readonly short: boolean;
}

interface SlackAttachment {
  readonly color: string;
  readonly title: string;
  readonly text: string;
  readonly fields: ReadonlyArray<SlackAttachmentField>;
  readonly footer: string;
  readonly ts: number;
  readonly title_link?: string;
}

const formatSlackWebhook = (input: FormatMessageInput): FormattedWebhookRequest => {
  const title = buildEventTitle(input);
  const summary = buildEventSummary(input);
  const checkUrl = buildCheckUrl(input.publicUrl, input.check?.id);
  const snippet = truncateSnippet(input.pingSnippet);

  const fields: Array<SlackAttachmentField> = [];
  if (input.check) {
    fields.push(
      { title: "Check", value: input.check.name, short: true },
      { title: "Status", value: input.check.status, short: true },
      { title: "Last ping", value: input.check.lastPingAt ?? "Never", short: true },
      { title: "Next deadline", value: input.check.nextDeadlineAt ?? "N/A", short: true },
    );
  }
  if (input.exitCode !== null && input.exitCode !== undefined) {
    fields.push({ title: "Exit code", value: String(input.exitCode), short: true });
  }
  if (snippet) {
    fields.push({ title: "Ping snippet", value: `\`\`\`${snippet}\`\`\``, short: false });
  }

  const ts = Math.floor(Date.parse(input.occurredAt) / 1000);
  const attachment: SlackAttachment = checkUrl
    ? {
        color: SLACK_COLORS[input.event],
        title,
        text: summary,
        fields,
        footer: "Pigeon",
        ts,
        title_link: checkUrl,
      }
    : {
        color: SLACK_COLORS[input.event],
        title,
        text: summary,
        fields,
        footer: "Pigeon",
        ts,
      };

  return {
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      text: `${title} — ${summary}`,
      attachments: [attachment],
    }),
  };
};

const formatNtfyWebhook = (input: FormatMessageInput): FormattedWebhookRequest => {
  const title = stripHeaderNewlines(buildEventTitle(input));
  const emailFormatted = formatEmailMessage(input);
  const checkUrl = buildCheckUrl(input.publicUrl, input.check?.id);

  if (checkUrl) {
    return {
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        Title: title,
        Priority: NTFY_PRIORITIES[input.event],
        Tags: NTFY_TAGS[input.event],
        Click: stripHeaderNewlines(checkUrl),
      },
      body: emailFormatted.text,
    };
  }

  return {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      Title: title,
      Priority: NTFY_PRIORITIES[input.event],
      Tags: NTFY_TAGS[input.event],
    },
    body: emailFormatted.text,
  };
};

/**
 * Shape a notification event for the requested webhook preset (`generic`, `discord`, `slack`, `ntfy`).
 */
export const formatWebhookRequest = (
  preset: WebhookPreset,
  input: FormatMessageInput,
): FormattedWebhookRequest => {
  switch (preset) {
    case "generic":
      return {
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(buildGenericWebhookPayload(input)),
      };
    case "discord":
      return formatDiscordWebhook(input);
    case "slack":
      return formatSlackWebhook(input);
    case "ntfy":
      return formatNtfyWebhook(input);
  }
};
