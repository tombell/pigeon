import { Channel, ChannelId, ChannelNotFound } from "@pigeon/contract";
import type {
  ChannelConfig,
  CreateChannelPayload,
  UpdateChannelPayload,
  WebhookPreset,
} from "@pigeon/contract";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { DbClient } from "../db.ts";

const decodeChannelIdSync = Schema.decodeUnknownSync(ChannelId);

/**
 * Deterministic channel ID used for the automatic single-owner default email
 * channel when a check has no explicit `check_channels` links and
 * `PIGEON_ALERT_EMAIL` is configured.
 */
export const DEFAULT_EMAIL_CHANNEL_ID = decodeChannelIdSync("chn_default_email");
export const DEFAULT_EMAIL_CHANNEL_NAME = "Default Email";

interface ChannelRow {
  readonly id: string;
  readonly name: string;
  readonly type: "email" | "webhook";
  readonly preset: WebhookPreset | null;
  readonly config: string;
  readonly enabled: number;
  readonly created_at: string;
  readonly updated_at: string;
}

interface SerializedChannelConfig {
  readonly type: "email" | "webhook";
  readonly preset: WebhookPreset | null;
  readonly json: string;
}

const StoredEmailConfigSchema = Schema.fromJsonString(
  Schema.Struct({
    address: Schema.optional(Schema.String),
    to: Schema.optional(Schema.String),
  }),
);

const StoredWebhookConfigSchema = Schema.fromJsonString(
  Schema.Struct({
    url: Schema.String,
    headers: Schema.optional(Schema.Record(Schema.String, Schema.String)),
  }),
);

const decodeStoredEmailConfig = Schema.decodeUnknownSync(StoredEmailConfigSchema);
const decodeStoredWebhookConfig = Schema.decodeUnknownSync(StoredWebhookConfigSchema);
const decodeChannelSync = Schema.decodeUnknownSync(Channel);

const parseStoredConfig = (row: ChannelRow): ChannelConfig => {
  if (row.type === "email") {
    const parsed = decodeStoredEmailConfig(row.config);
    return {
      type: "email",
      address: parsed.address ?? parsed.to ?? "",
    };
  }

  const parsed = decodeStoredWebhookConfig(row.config);
  const preset: WebhookPreset = row.preset ?? "generic";
  return parsed.headers !== undefined
    ? { type: "webhook", url: parsed.url, preset, headers: parsed.headers }
    : { type: "webhook", url: parsed.url, preset };
};

const serializeChannelConfig = (config: ChannelConfig): SerializedChannelConfig => {
  if (config.type === "email") {
    return {
      type: "email",
      preset: null,
      json: JSON.stringify({ address: config.address }),
    };
  }

  const stored =
    config.headers && Object.keys(config.headers).length > 0
      ? { url: config.url, headers: config.headers }
      : { url: config.url };

  return {
    type: "webhook",
    preset: config.preset,
    json: JSON.stringify(stored),
  };
};

export const rowToChannel = (row: ChannelRow): Channel =>
  decodeChannelSync({
    id: row.id,
    name: row.name,
    config: parseStoredConfig(row),
    enabled: row.enabled === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  });

const generateChannelId = (): ChannelId =>
  decodeChannelIdSync(`chn_${crypto.randomUUID().replaceAll("-", "")}`);

export const listChannels = <R>(db: DbClient<R>): Effect.Effect<ReadonlyArray<Channel>, never, R> =>
  db
    .prepare(
      `SELECT id, name, type, preset, config, enabled, created_at, updated_at
       FROM channels
       ORDER BY created_at ASC, id ASC`,
    )
    .all<ChannelRow>()
    .pipe(Effect.map((result) => result.results.map(rowToChannel)));

export const getChannelById = <R>(
  db: DbClient<R>,
  channelId: ChannelId,
): Effect.Effect<Channel, ChannelNotFound, R> =>
  Effect.gen(function* () {
    const row = yield* db
      .prepare(
        `SELECT id, name, type, preset, config, enabled, created_at, updated_at
         FROM channels
         WHERE id = ?`,
      )
      .bind(channelId)
      .first<ChannelRow>();

    if (!row) {
      return yield* Effect.fail(
        new ChannelNotFound({
          channelId,
          message: `Channel ${channelId} not found`,
        }),
      );
    }

    return rowToChannel(row);
  });

export const createChannel = <R>(
  db: DbClient<R>,
  payload: CreateChannelPayload,
  nowIso: string = new Date().toISOString(),
): Effect.Effect<Channel, never, R> =>
  Effect.gen(function* () {
    const id = generateChannelId();
    const serialized = serializeChannelConfig(payload.config);
    const enabled = payload.enabled ?? true;

    yield* db
      .prepare(
        `INSERT INTO channels (id, name, type, preset, config, enabled, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        id,
        payload.name.trim(),
        serialized.type,
        serialized.preset,
        serialized.json,
        enabled ? 1 : 0,
        nowIso,
        nowIso,
      )
      .run();

    return decodeChannelSync({
      id,
      name: payload.name.trim(),
      config: payload.config,
      enabled,
      createdAt: nowIso,
      updatedAt: nowIso,
    });
  });

export const updateChannel = <R>(
  db: DbClient<R>,
  channelId: ChannelId,
  payload: UpdateChannelPayload,
  nowIso: string = new Date().toISOString(),
): Effect.Effect<Channel, ChannelNotFound, R> =>
  Effect.gen(function* () {
    const existing = yield* getChannelById(db, channelId);

    const nextName = payload.name !== undefined ? payload.name.trim() : existing.name;
    const nextConfig = payload.config ?? existing.config;
    const nextEnabled = payload.enabled ?? existing.enabled;
    const serialized = serializeChannelConfig(nextConfig);

    yield* db
      .prepare(
        `UPDATE channels
         SET name = ?, type = ?, preset = ?, config = ?, enabled = ?, updated_at = ?
         WHERE id = ?`,
      )
      .bind(
        nextName,
        serialized.type,
        serialized.preset,
        serialized.json,
        nextEnabled ? 1 : 0,
        nowIso,
        channelId,
      )
      .run();

    return decodeChannelSync({
      id: existing.id,
      name: nextName,
      config: nextConfig,
      enabled: nextEnabled,
      createdAt: existing.createdAt,
      updatedAt: nowIso,
    });
  });

export const deleteChannel = <R>(
  db: DbClient<R>,
  channelId: ChannelId,
): Effect.Effect<void, ChannelNotFound, R> =>
  Effect.gen(function* () {
    const result = yield* db.prepare("DELETE FROM channels WHERE id = ?").bind(channelId).run();
    const changes = result.meta?.changes ?? 0;
    if (changes === 0) {
      return yield* Effect.fail(
        new ChannelNotFound({
          channelId,
          message: `Channel ${channelId} not found`,
        }),
      );
    }
  });

/**
 * Ensure the automatic single-owner default email channel exists in `channels`
 * so fallback notifications satisfy the `notifications.channel_id` foreign key
 * and can be inspected or disabled via `/api/channels`.
 */
export const ensureDefaultEmailChannel = <R>(
  db: DbClient<R>,
  alertEmail: string,
  nowIso: string = new Date().toISOString(),
): Effect.Effect<Channel | null, never, R> =>
  Effect.gen(function* () {
    const trimmed = alertEmail.trim();
    if (trimmed.length === 0) {
      return null;
    }

    yield* db
      .prepare(
        `INSERT OR IGNORE INTO channels (id, name, type, preset, config, enabled, created_at, updated_at)
         VALUES (?, ?, 'email', NULL, ?, 1, ?, ?)`,
      )
      .bind(
        DEFAULT_EMAIL_CHANNEL_ID,
        DEFAULT_EMAIL_CHANNEL_NAME,
        JSON.stringify({ address: trimmed }),
        nowIso,
        nowIso,
      )
      .run();

    const row = yield* db
      .prepare(
        `SELECT id, name, type, preset, config, enabled, created_at, updated_at
         FROM channels
         WHERE id = ?`,
      )
      .bind(DEFAULT_EMAIL_CHANNEL_ID)
      .first<ChannelRow>();

    return row ? rowToChannel(row) : null;
  });

/**
 * Resolve all enabled channels that should receive notifications for a check.
 *
 * - If the check has one or more rows in `check_channels`, only those linked
 *   channels (filtered to `enabled = 1`) are returned.
 * - If the check has no rows in `check_channels` and `defaultAlertEmail` is
 *   configured, falls back to the automatic single-owner default email channel
 *   (if enabled).
 */
export const resolveChannelsForCheck = <R>(
  db: DbClient<R>,
  checkId: string,
  defaultAlertEmail?: string | null,
  nowIso: string = new Date().toISOString(),
): Effect.Effect<ReadonlyArray<Channel>, never, R> =>
  Effect.gen(function* () {
    const linkedCount = yield* db
      .prepare("SELECT count(*) AS count FROM check_channels WHERE check_id = ?")
      .bind(checkId)
      .first<{ count: number }>();

    if ((linkedCount?.count ?? 0) > 0) {
      const rows = yield* db
        .prepare(
          `SELECT c.id, c.name, c.type, c.preset, c.config, c.enabled, c.created_at, c.updated_at
           FROM channels c
           INNER JOIN check_channels cc ON cc.channel_id = c.id
           WHERE cc.check_id = ? AND c.enabled = 1
           ORDER BY c.created_at ASC, c.id ASC`,
        )
        .bind(checkId)
        .all<ChannelRow>();

      return rows.results.map(rowToChannel);
    }

    if (defaultAlertEmail && defaultAlertEmail.trim().length > 0) {
      const defaultChannel = yield* ensureDefaultEmailChannel(db, defaultAlertEmail, nowIso);
      if (defaultChannel && defaultChannel.enabled) {
        return [defaultChannel];
      }
    }

    return [];
  });
