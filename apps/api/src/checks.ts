import {
  ChannelId,
  ChannelNotFound,
  Check,
  CheckId,
  CheckNotFound,
  InvalidSchedule,
  Ping,
  PingId,
  PingKey,
  ValidationError,
} from "@pigeon/contract";
import type {
  CheckSchedule,
  CheckStatus,
  CheckStatusCounts,
  CreateCheckPayload,
  DashboardSummary,
  PingKind,
  PingListResponse,
  RunHistoryResponse,
  SchedulePreviewPayload,
  SchedulePreviewResponse,
  UpdateCheckPayload,
} from "@pigeon/contract";
import {
  buildRunHistory,
  computeNextDeadlines,
  computeNextExpectedAt,
  formatUtcTimestamp,
  toUtcDateTime,
  validateSchedule,
} from "@pigeon/core";
import type { CheckState, ScheduleConfig, ScheduleError } from "@pigeon/core";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { base64UrlEncode } from "./auth/crypto.ts";
import type { DbClient, DbPreparedStatement } from "./db.ts";
import { rowToNotification } from "./notifications/index.ts";
import type { NotificationRow } from "./notifications/index.ts";

export interface CheckRow {
  readonly id: string;
  readonly ping_key: string;
  readonly name: string;
  readonly description: string | null;
  readonly tags: string;
  readonly schedule_type: "period" | "cron";
  readonly period_seconds: number | null;
  readonly cron_expr: string | null;
  readonly timezone: string | null;
  readonly grace_seconds: number;
  readonly status: CheckStatus;
  readonly last_ping_at: string | null;
  readonly last_start_at: string | null;
  readonly next_deadline_at: string | null;
  readonly current_incident_id: string | null;
  readonly status_changed_at: string;
  readonly created_at: string;
  readonly updated_at: string;
}

interface CheckChannelRow {
  readonly check_id: string;
  readonly channel_id: string;
}

interface PingRow {
  readonly id: string;
  readonly check_id: string;
  readonly received_at: string;
  readonly kind: PingKind;
  readonly exit_code: number | null;
  readonly duration_ms: number | null;
  readonly body: string | null;
  readonly remote_addr: string | null;
  readonly user_agent: string | null;
  readonly prior_status: CheckStatus | null;
}

const StoredTagsSchema = Schema.fromJsonString(Schema.Array(Schema.String));

const decodeCheckSync = Schema.decodeUnknownSync(Check);
const decodeCheckIdSync = Schema.decodeUnknownSync(CheckId);
const decodeChannelIdSync = Schema.decodeUnknownSync(ChannelId);
const decodePingKeySync = Schema.decodeUnknownSync(PingKey);
const decodePingSync = Schema.decodeUnknownSync(Ping);
const decodePingIdSync = Schema.decodeUnknownSync(PingId);
const decodeStoredTagsSync = Schema.decodeUnknownSync(StoredTagsSchema);

const DEFAULT_PING_LIST_LIMIT = 50;
const DASHBOARD_LIST_LIMIT = 10;
const DEFAULT_RUN_HISTORY_LIMIT = 14;
// Cloudflare D1 caps bound parameters per statement at 100; stay safely below that.
const D1_IN_CHUNK_SIZE = 90;

const chunkArray = <T>(
  items: ReadonlyArray<T>,
  chunkSize: number,
): ReadonlyArray<ReadonlyArray<T>> => {
  const chunks: Array<ReadonlyArray<T>> = [];
  for (let i = 0; i < items.length; i += chunkSize) {
    chunks.push(items.slice(i, i + chunkSize));
  }
  return chunks;
};

export const CHECK_SELECT_COLUMNS = `
  id,
  ping_key,
  name,
  description,
  tags,
  schedule_type,
  period_seconds,
  cron_expr,
  timezone,
  grace_seconds,
  status,
  last_ping_at,
  last_start_at,
  next_deadline_at,
  current_incident_id,
  status_changed_at,
  created_at,
  updated_at
`;

export const generateCheckId = (): CheckId =>
  decodeCheckIdSync(`chk_${crypto.randomUUID().replaceAll("-", "")}`);

export const generatePingId = (): PingId =>
  decodePingIdSync(`png_${crypto.randomUUID().replaceAll("-", "")}`);

export const generatePingKey = (): PingKey => {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return decodePingKeySync(base64UrlEncode(bytes));
};

export const generateIncidentId = (): string => `inc_${crypto.randomUUID().replaceAll("-", "")}`;

const normalizeTags = (tags: ReadonlyArray<string>): ReadonlyArray<string> => {
  const seen = new Set<string>();
  const normalized: Array<string> = [];
  for (const tag of tags) {
    const trimmed = tag.trim();
    if (trimmed.length > 0 && !seen.has(trimmed)) {
      seen.add(trimmed);
      normalized.push(trimmed);
    }
  }
  return normalized;
};

const dedupeChannelIds = (channelIds: ReadonlyArray<ChannelId>): ReadonlyArray<ChannelId> => {
  const seen = new Set<ChannelId>();
  const unique: Array<ChannelId> = [];
  for (const id of channelIds) {
    if (!seen.has(id)) {
      seen.add(id);
      unique.push(id);
    }
  }
  return unique;
};

export const rowToScheduleConfig = (row: CheckRow): ScheduleConfig =>
  row.schedule_type === "period"
    ? {
        scheduleType: "period",
        periodSeconds: row.period_seconds ?? 1,
        graceSeconds: row.grace_seconds,
      }
    : {
        scheduleType: "cron",
        cronExpr: row.cron_expr ?? "",
        timezone: row.timezone ?? "",
        graceSeconds: row.grace_seconds,
      };

export const rowToCheckState = (row: CheckRow): Effect.Effect<CheckState, ScheduleError> =>
  Effect.gen(function* () {
    const lastPingAt = row.last_ping_at !== null ? yield* toUtcDateTime(row.last_ping_at) : null;
    const lastStartAt = row.last_start_at !== null ? yield* toUtcDateTime(row.last_start_at) : null;
    const nextDeadlineAt =
      row.next_deadline_at !== null ? yield* toUtcDateTime(row.next_deadline_at) : null;

    return {
      status: row.status,
      schedule: rowToScheduleConfig(row),
      lastPingAt,
      lastStartAt,
      nextDeadlineAt,
      currentIncidentId: row.current_incident_id,
    };
  });

export const rowToCheck = (row: CheckRow, channelIds: ReadonlyArray<ChannelId>): Check =>
  decodeCheckSync({
    id: row.id,
    pingKey: row.ping_key,
    name: row.name,
    description: row.description,
    tags: decodeStoredTagsSync(row.tags),
    schedule: rowToScheduleConfig(row),
    status: row.status,
    lastPingAt: row.last_ping_at,
    lastStartAt: row.last_start_at,
    nextDeadlineAt: row.next_deadline_at,
    channelIds,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  });

const rowToPing = (row: PingRow): Ping =>
  decodePingSync({
    id: row.id,
    checkId: row.check_id,
    kind: row.kind,
    receivedAt: row.received_at,
    body: row.body,
    remoteIp: row.remote_addr,
    userAgent: row.user_agent,
    exitCode: row.exit_code,
    durationMs: row.duration_ms,
    priorStatus: row.prior_status,
  });

const mapScheduleError = (error: ScheduleError): InvalidSchedule =>
  new InvalidSchedule({
    message: error.message,
    field: error.field,
  });

const DEFAULT_PREVIEW_COUNT = 3;

/**
 * Upcoming expected pings and grace deadlines for a schedule, using the same evaluator as the
 * sweep so the dashboard preview matches when alerts would actually fire.
 */
export const previewSchedule = (
  payload: SchedulePreviewPayload,
  nowIso: string,
): Effect.Effect<SchedulePreviewResponse, InvalidSchedule> =>
  Effect.gen(function* () {
    yield* validateSchedule(payload.schedule).pipe(Effect.mapError(mapScheduleError));

    const occurrences: Array<{ readonly expectedAt: string; readonly graceEndsAt: string }> = [];
    let cursor = yield* toUtcDateTime(payload.from ?? nowIso).pipe(
      Effect.mapError(mapScheduleError),
    );

    for (let i = 0; i < (payload.count ?? DEFAULT_PREVIEW_COUNT); i += 1) {
      const deadlines = yield* computeNextDeadlines(payload.schedule, cursor).pipe(
        Effect.mapError(mapScheduleError),
      );
      occurrences.push({
        expectedAt: formatUtcTimestamp(deadlines.expectedAt),
        graceEndsAt: formatUtcTimestamp(deadlines.graceEndsAt),
      });
      cursor = deadlines.expectedAt;
    }

    return { occurrences };
  });

const fetchChannelIdsMap = <R>(
  db: DbClient<R>,
  checkIds?: ReadonlyArray<string>,
): Effect.Effect<Map<string, Array<ChannelId>>, never, R> =>
  Effect.gen(function* () {
    const map = new Map<string, Array<ChannelId>>();
    if (checkIds && checkIds.length === 0) {
      return map;
    }

    const appendRows = (rows: ReadonlyArray<CheckChannelRow>) => {
      for (const row of rows) {
        const channelId = decodeChannelIdSync(row.channel_id);
        const list = map.get(row.check_id);
        if (list) {
          list.push(channelId);
        } else {
          map.set(row.check_id, [channelId]);
        }
      }
    };

    if (!checkIds) {
      const { results } = yield* db
        .prepare(
          `SELECT check_id, channel_id
           FROM check_channels
           ORDER BY created_at ASC, channel_id ASC`,
        )
        .all<CheckChannelRow>();
      appendRows(results);
      return map;
    }

    for (const chunk of chunkArray(checkIds, D1_IN_CHUNK_SIZE)) {
      const placeholders = chunk.map(() => "?").join(", ");
      const { results } = yield* db
        .prepare(
          `SELECT check_id, channel_id
           FROM check_channels
           WHERE check_id IN (${placeholders})
           ORDER BY created_at ASC, channel_id ASC`,
        )
        .bind(...chunk)
        .all<CheckChannelRow>();
      appendRows(results);
    }

    return map;
  });

const verifyChannelsExist = <R>(
  db: DbClient<R>,
  channelIds: ReadonlyArray<ChannelId>,
): Effect.Effect<void, ChannelNotFound, R> =>
  Effect.gen(function* () {
    if (channelIds.length === 0) {
      return;
    }

    const existing = new Set<string>();
    for (const chunk of chunkArray(channelIds, D1_IN_CHUNK_SIZE)) {
      const placeholders = chunk.map(() => "?").join(", ");
      const { results } = yield* db
        .prepare(`SELECT id FROM channels WHERE id IN (${placeholders})`)
        .bind(...chunk)
        .all<{ readonly id: string }>();

      for (const row of results) {
        existing.add(row.id);
      }
    }

    for (const channelId of channelIds) {
      if (!existing.has(channelId)) {
        return yield* Effect.fail(
          new ChannelNotFound({
            channelId,
            message: `Channel ${channelId} not found`,
          }),
        );
      }
    }
  });

const buildInsertCheckChannelStatements = <R>(
  db: DbClient<R>,
  checkId: string,
  channelIds: ReadonlyArray<ChannelId>,
  nowIso: string,
): Array<DbPreparedStatement<R>> =>
  channelIds.map((channelId) =>
    db
      .prepare(
        `INSERT INTO check_channels (check_id, channel_id, created_at)
         VALUES (?, ?, ?)`,
      )
      .bind(checkId, channelId, nowIso),
  );

const getCheckRowById = <R>(
  db: DbClient<R>,
  checkId: CheckId,
): Effect.Effect<CheckRow, CheckNotFound, R> =>
  Effect.gen(function* () {
    const row = yield* db
      .prepare(`SELECT ${CHECK_SELECT_COLUMNS} FROM checks WHERE id = ?`)
      .bind(checkId)
      .first<CheckRow>();

    if (!row) {
      return yield* Effect.fail(
        new CheckNotFound({
          checkId,
          message: `Check ${checkId} not found`,
        }),
      );
    }

    return row;
  });

export interface ListChecksFilter {
  readonly status?: CheckStatus | undefined;
  readonly tag?: string | undefined;
  readonly search?: string | undefined;
}

export const listChecks = <R>(
  db: DbClient<R>,
  filter: ListChecksFilter = {},
): Effect.Effect<ReadonlyArray<Check>, never, R> =>
  Effect.gen(function* () {
    const clauses: Array<string> = [];
    const params: Array<unknown> = [];

    if (filter.status !== undefined) {
      clauses.push("status = ?");
      params.push(filter.status);
    }

    if (filter.tag !== undefined && filter.tag.trim().length > 0) {
      clauses.push("EXISTS (SELECT 1 FROM json_each(checks.tags) WHERE json_each.value = ?)");
      params.push(filter.tag.trim());
    }

    if (filter.search !== undefined && filter.search.trim().length > 0) {
      const escaped = filter.search
        .trim()
        .toLowerCase()
        .replaceAll(/[%_\\]/g, String.raw`\$&`);
      const pattern = `%${escaped}%`;
      clauses.push(
        String.raw`(LOWER(name) LIKE ? ESCAPE '\' OR LOWER(COALESCE(description, '')) LIKE ? ESCAPE '\')`,
      );
      params.push(pattern, pattern);
    }

    const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    const query = `SELECT ${CHECK_SELECT_COLUMNS} FROM checks ${where} ORDER BY created_at DESC, id DESC`;
    const stmt = params.length > 0 ? db.prepare(query).bind(...params) : db.prepare(query);
    const { results: rows } = yield* stmt.all<CheckRow>();

    if (rows.length === 0) {
      return [];
    }

    const channelMap =
      clauses.length === 0
        ? yield* fetchChannelIdsMap(db)
        : yield* fetchChannelIdsMap(
            db,
            rows.map((row) => row.id),
          );
    return rows.map((row) => rowToCheck(row, channelMap.get(row.id) ?? []));
  });

export const getCheckById = <R>(
  db: DbClient<R>,
  checkId: CheckId,
): Effect.Effect<Check, CheckNotFound, R> =>
  Effect.gen(function* () {
    const row = yield* getCheckRowById(db, checkId);
    const channelMap = yield* fetchChannelIdsMap(db, [row.id]);
    return rowToCheck(row, channelMap.get(row.id) ?? []);
  });

export const createCheck = <R>(
  db: DbClient<R>,
  payload: CreateCheckPayload,
  nowIso: string = new Date().toISOString(),
): Effect.Effect<Check, InvalidSchedule | ChannelNotFound, R> =>
  Effect.gen(function* () {
    yield* validateSchedule(payload.schedule).pipe(Effect.mapError(mapScheduleError));

    const channelIds = dedupeChannelIds(payload.channelIds ?? []);
    yield* verifyChannelsExist(db, channelIds);

    const id = generateCheckId();
    const pingKey = generatePingKey();
    const name = payload.name.trim();
    const description = payload.description ?? null;
    const tags = normalizeTags(payload.tags ?? []);

    const scheduleType = payload.schedule.scheduleType;
    const periodSeconds =
      payload.schedule.scheduleType === "period" ? payload.schedule.periodSeconds : null;
    const cronExpr =
      payload.schedule.scheduleType === "cron" ? payload.schedule.cronExpr.trim() : null;
    const timezone = payload.schedule.scheduleType === "cron" ? payload.schedule.timezone : null;
    const graceSeconds = payload.schedule.graceSeconds;

    const insertCheckStmt = db
      .prepare(
        `INSERT INTO checks (
           id, ping_key, name, description, tags,
           schedule_type, period_seconds, cron_expr, timezone, grace_seconds,
           status, last_ping_at, last_start_at, next_deadline_at, current_incident_id,
           status_changed_at, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'new', NULL, NULL, NULL, NULL, ?, ?, ?)`,
      )
      .bind(
        id,
        pingKey,
        name,
        description,
        JSON.stringify(tags),
        scheduleType,
        periodSeconds,
        cronExpr,
        timezone,
        graceSeconds,
        nowIso,
        nowIso,
        nowIso,
      );

    if (channelIds.length > 0) {
      yield* db.batch([
        insertCheckStmt,
        ...buildInsertCheckChannelStatements(db, id, channelIds, nowIso),
      ]);
    } else {
      yield* insertCheckStmt.run();
    }

    return decodeCheckSync({
      id,
      pingKey,
      name,
      description,
      tags,
      schedule:
        payload.schedule.scheduleType === "cron"
          ? { ...payload.schedule, cronExpr: payload.schedule.cronExpr.trim() }
          : payload.schedule,
      status: "new",
      lastPingAt: null,
      lastStartAt: null,
      nextDeadlineAt: null,
      channelIds,
      createdAt: nowIso,
      updatedAt: nowIso,
    });
  });

export const updateCheck = <R>(
  db: DbClient<R>,
  checkId: CheckId,
  payload: UpdateCheckPayload,
  nowIso: string = new Date().toISOString(),
): Effect.Effect<Check, CheckNotFound | InvalidSchedule | ChannelNotFound, R> =>
  Effect.gen(function* () {
    const existingRow = yield* getCheckRowById(db, checkId);
    const existingChannelsMap = yield* fetchChannelIdsMap(db, [checkId]);
    const existingChannels = existingChannelsMap.get(checkId) ?? [];

    const nextName = payload.name !== undefined ? payload.name.trim() : existingRow.name;
    const nextDescription =
      payload.description !== undefined ? payload.description : existingRow.description;
    const nextTags =
      payload.tags !== undefined
        ? normalizeTags(payload.tags)
        : decodeStoredTagsSync(existingRow.tags);
    const nextSchedule: CheckSchedule =
      payload.schedule !== undefined
        ? payload.schedule.scheduleType === "cron"
          ? { ...payload.schedule, cronExpr: payload.schedule.cronExpr.trim() }
          : payload.schedule
        : rowToScheduleConfig(existingRow);

    if (payload.schedule !== undefined) {
      yield* validateSchedule(nextSchedule).pipe(Effect.mapError(mapScheduleError));
    }

    const nextChannelIds =
      payload.channelIds !== undefined ? dedupeChannelIds(payload.channelIds) : existingChannels;
    if (payload.channelIds !== undefined) {
      yield* verifyChannelsExist(db, nextChannelIds);
    }

    let nextDeadlineAt = existingRow.next_deadline_at;
    if (
      payload.schedule !== undefined &&
      (existingRow.status === "up" || existingRow.status === "grace")
    ) {
      const baseTime = existingRow.last_ping_at ?? nowIso;
      const deadlines = yield* computeNextDeadlines(nextSchedule, baseTime).pipe(
        Effect.mapError(mapScheduleError),
      );
      nextDeadlineAt = formatUtcTimestamp(
        existingRow.status === "up" ? deadlines.expectedAt : deadlines.graceEndsAt,
      );
    }

    const periodSeconds =
      nextSchedule.scheduleType === "period" ? nextSchedule.periodSeconds : null;
    const cronExpr = nextSchedule.scheduleType === "cron" ? nextSchedule.cronExpr : null;
    const timezone = nextSchedule.scheduleType === "cron" ? nextSchedule.timezone : null;

    const updateCheckStmt = db
      .prepare(
        `UPDATE checks
         SET name = ?,
             description = ?,
             tags = ?,
             schedule_type = ?,
             period_seconds = ?,
             cron_expr = ?,
             timezone = ?,
             grace_seconds = ?,
             next_deadline_at = ?,
             updated_at = ?
         WHERE id = ?`,
      )
      .bind(
        nextName,
        nextDescription,
        JSON.stringify(nextTags),
        nextSchedule.scheduleType,
        periodSeconds,
        cronExpr,
        timezone,
        nextSchedule.graceSeconds,
        nextDeadlineAt,
        nowIso,
        checkId,
      );

    if (payload.channelIds !== undefined) {
      const deleteChannelsStmt = db
        .prepare("DELETE FROM check_channels WHERE check_id = ?")
        .bind(checkId);
      yield* db.batch([
        updateCheckStmt,
        deleteChannelsStmt,
        ...buildInsertCheckChannelStatements(db, checkId, nextChannelIds, nowIso),
      ]);
    } else {
      yield* updateCheckStmt.run();
    }

    return decodeCheckSync({
      id: existingRow.id,
      pingKey: existingRow.ping_key,
      name: nextName,
      description: nextDescription,
      tags: nextTags,
      schedule: nextSchedule,
      status: existingRow.status,
      lastPingAt: existingRow.last_ping_at,
      lastStartAt: existingRow.last_start_at,
      nextDeadlineAt,
      channelIds: nextChannelIds,
      createdAt: existingRow.created_at,
      updatedAt: nowIso,
    });
  });

export const pauseCheck = <R>(
  db: DbClient<R>,
  checkId: CheckId,
  nowIso: string = new Date().toISOString(),
): Effect.Effect<Check, CheckNotFound, R> =>
  Effect.gen(function* () {
    const existingRow = yield* getCheckRowById(db, checkId);
    const channelMap = yield* fetchChannelIdsMap(db, [checkId]);
    const channelIds = channelMap.get(checkId) ?? [];

    if (existingRow.status === "paused") {
      return rowToCheck(existingRow, channelIds);
    }

    yield* db
      .prepare(
        `UPDATE checks
         SET status = 'paused',
             last_start_at = NULL,
             next_deadline_at = NULL,
             current_incident_id = NULL,
             status_changed_at = ?,
             updated_at = ?
         WHERE id = ?`,
      )
      .bind(nowIso, nowIso, checkId)
      .run();

    return rowToCheck(
      {
        ...existingRow,
        status: "paused",
        last_start_at: null,
        next_deadline_at: null,
        current_incident_id: null,
        status_changed_at: nowIso,
        updated_at: nowIso,
      },
      channelIds,
    );
  });

export const resumeCheck = <R>(
  db: DbClient<R>,
  checkId: CheckId,
  nowIso: string = new Date().toISOString(),
): Effect.Effect<Check, CheckNotFound, R> =>
  Effect.gen(function* () {
    const existingRow = yield* getCheckRowById(db, checkId);
    const channelMap = yield* fetchChannelIdsMap(db, [checkId]);
    const channelIds = channelMap.get(checkId) ?? [];

    if (existingRow.status !== "paused") {
      return rowToCheck(existingRow, channelIds);
    }

    const schedule = rowToScheduleConfig(existingRow);
    const nowUtc = yield* toUtcDateTime(nowIso).pipe(Effect.orDie);

    const nextStatus: CheckStatus = existingRow.last_ping_at === null ? "new" : "up";
    const nextDeadlineAt =
      nextStatus === "up"
        ? formatUtcTimestamp(yield* computeNextExpectedAt(schedule, nowUtc).pipe(Effect.orDie))
        : null;

    yield* db
      .prepare(
        `UPDATE checks
         SET status = ?,
             last_start_at = NULL,
             next_deadline_at = ?,
             current_incident_id = NULL,
             status_changed_at = ?,
             updated_at = ?
         WHERE id = ?`,
      )
      .bind(nextStatus, nextDeadlineAt, nowIso, nowIso, checkId)
      .run();

    return rowToCheck(
      {
        ...existingRow,
        status: nextStatus,
        last_start_at: null,
        next_deadline_at: nextDeadlineAt,
        current_incident_id: null,
        status_changed_at: nowIso,
        updated_at: nowIso,
      },
      channelIds,
    );
  });

export const deleteCheck = <R>(
  db: DbClient<R>,
  checkId: CheckId,
): Effect.Effect<void, CheckNotFound, R> =>
  Effect.gen(function* () {
    const result = yield* db.prepare("DELETE FROM checks WHERE id = ?").bind(checkId).run();
    if ((result.meta?.changes ?? 0) === 0) {
      return yield* Effect.fail(
        new CheckNotFound({
          checkId,
          message: `Check ${checkId} not found`,
        }),
      );
    }
  });

const encodePingCursor = (receivedAt: string, id: string): string => `${receivedAt}|${id}`;

const decodePingCursor = (
  cursor: string,
): Effect.Effect<{ readonly receivedAt: string; readonly id: string }, ValidationError> => {
  const separatorIndex = cursor.indexOf("|");
  if (separatorIndex <= 0 || separatorIndex === cursor.length - 1) {
    return Effect.fail(
      new ValidationError({
        message: "Invalid pagination cursor.",
        issues: [{ path: "cursor", message: "Cursor format is invalid." }],
      }),
    );
  }
  const receivedAt = cursor.slice(0, separatorIndex);
  const id = cursor.slice(separatorIndex + 1);
  if (Number.isNaN(Date.parse(receivedAt)) || id.trim().length === 0) {
    return Effect.fail(
      new ValidationError({
        message: "Invalid pagination cursor.",
        issues: [{ path: "cursor", message: "Cursor timestamp or ID is invalid." }],
      }),
    );
  }
  return Effect.succeed({ receivedAt, id });
};

export interface ListCheckPingsOptions {
  readonly limit?: number | undefined;
  readonly cursor?: string | undefined;
  readonly kind?: PingKind | undefined;
}

export const listCheckPings = <R>(
  db: DbClient<R>,
  checkId: CheckId,
  options: ListCheckPingsOptions = {},
): Effect.Effect<PingListResponse, CheckNotFound | ValidationError, R> =>
  Effect.gen(function* () {
    const exists = yield* db
      .prepare("SELECT 1 AS found FROM checks WHERE id = ?")
      .bind(checkId)
      .first<{ readonly found: number }>();

    if (!exists) {
      return yield* Effect.fail(
        new CheckNotFound({
          checkId,
          message: `Check ${checkId} not found`,
        }),
      );
    }

    const limit = options.limit ?? DEFAULT_PING_LIST_LIMIT;
    const clauses: Array<string> = ["check_id = ?"];
    const params: Array<unknown> = [checkId];

    if (options.kind !== undefined) {
      clauses.push("kind = ?");
      params.push(options.kind);
    }

    if (options.cursor !== undefined) {
      const parsedCursor = yield* decodePingCursor(options.cursor);
      clauses.push("(received_at < ? OR (received_at = ? AND id < ?))");
      params.push(parsedCursor.receivedAt, parsedCursor.receivedAt, parsedCursor.id);
    }

    params.push(limit + 1);

    const { results: rows } = yield* db
      .prepare(
        `SELECT id, check_id, received_at, kind, exit_code, duration_ms, body, remote_addr, user_agent,
                prior_status
         FROM pings
         WHERE ${clauses.join(" AND ")}
         ORDER BY received_at DESC, id DESC
         LIMIT ?`,
      )
      .bind(...params)
      .all<PingRow>();

    const hasMore = rows.length > limit;
    const pageRows = hasMore ? rows.slice(0, limit) : rows;
    const lastRow = pageRows.at(-1);
    const nextCursor =
      hasMore && lastRow ? encodePingCursor(lastRow.received_at, lastRow.id) : null;

    return {
      pings: pageRows.map(rowToPing),
      nextCursor,
    };
  });

export const getDashboardSummary = <R>(
  db: DbClient<R>,
  nowIso: string = new Date().toISOString(),
): Effect.Effect<DashboardSummary, never, R> =>
  Effect.gen(function* () {
    const [
      { results: countRows },
      { results: downRows },
      { results: upcomingRows },
      { results: notificationRows },
    ] = yield* Effect.all(
      [
        db
          .prepare("SELECT status, COUNT(*) AS count FROM checks GROUP BY status")
          .all<{ readonly status: CheckStatus; readonly count: number }>(),
        db
          .prepare(
            `SELECT ${CHECK_SELECT_COLUMNS}
             FROM checks
             WHERE status = 'down'
             ORDER BY status_changed_at DESC, updated_at DESC
             LIMIT ?`,
          )
          .bind(DASHBOARD_LIST_LIMIT)
          .all<CheckRow>(),
        db
          .prepare(
            `SELECT ${CHECK_SELECT_COLUMNS}
             FROM checks
             WHERE next_deadline_at IS NOT NULL
               AND status IN ('up', 'grace')
             ORDER BY next_deadline_at ASC
             LIMIT ?`,
          )
          .bind(DASHBOARD_LIST_LIMIT)
          .all<CheckRow>(),
        db
          .prepare(
            `SELECT id, check_id, channel_id, event, status, created_at, last_attempt_at, sent_at, error
             FROM notifications
             ORDER BY created_at DESC, id DESC
             LIMIT ?`,
          )
          .bind(DASHBOARD_LIST_LIMIT)
          .all<NotificationRow>(),
      ],
      { concurrency: "unbounded" },
    );

    const counts: Record<CheckStatus, number> = {
      new: 0,
      up: 0,
      grace: 0,
      down: 0,
      paused: 0,
    };
    let total = 0;
    for (const row of countRows) {
      counts[row.status] = row.count;
      total += row.count;
    }

    const checkIdsToHydrate = Array.from(
      new Set([...downRows.map((row) => row.id), ...upcomingRows.map((row) => row.id)]),
    );
    const channelMap = yield* fetchChannelIdsMap(db, checkIdsToHydrate);

    const summaryCounts: CheckStatusCounts = {
      total,
      new: counts.new,
      up: counts.up,
      grace: counts.grace,
      down: counts.down,
      paused: counts.paused,
    };

    return {
      counts: summaryCounts,
      recentlyDown: downRows.map((row) => rowToCheck(row, channelMap.get(row.id) ?? [])),
      upcomingDeadlines: upcomingRows.map((row) => rowToCheck(row, channelMap.get(row.id) ?? [])),
      recentNotifications: notificationRows.map(rowToNotification),
      generatedAt: nowIso,
    };
  });

interface RunPingRow {
  readonly check_id: string;
  readonly kind: "success" | "fail" | "exit_code";
  readonly exit_code: number | null;
  readonly duration_ms: number | null;
  readonly prior_status: CheckStatus | null;
  readonly received_at: string;
}

/**
 * Recent run outcomes for every check, for the overview's history strip.
 *
 * Reads at most `limit + 1` finishing pings per check (the extra one gives the oldest run
 * context for inferring a missed run), bounded by the per-check ping retention cap.
 */
export const getRunHistories = <R>(
  db: DbClient<R>,
  limit: number = DEFAULT_RUN_HISTORY_LIMIT,
): Effect.Effect<RunHistoryResponse, never, R> =>
  Effect.gen(function* () {
    const [{ results: checkRows }, { results: pingRows }] = yield* Effect.all(
      [
        db.prepare("SELECT id, status, status_changed_at FROM checks ORDER BY id").all<{
          readonly id: string;
          readonly status: CheckStatus;
          readonly status_changed_at: string;
        }>(),
        db
          .prepare(
            `SELECT check_id, kind, exit_code, duration_ms, prior_status, received_at
             FROM (
               SELECT check_id, kind, exit_code, duration_ms, prior_status, received_at, id,
                      ROW_NUMBER() OVER (
                        PARTITION BY check_id ORDER BY received_at DESC, id DESC
                      ) AS run_rank
               FROM pings
               WHERE kind <> 'start'
             )
             WHERE run_rank <= ?
             ORDER BY check_id, received_at ASC, id ASC`,
          )
          .bind(limit + 1)
          .all<RunPingRow>(),
      ],
      { concurrency: "unbounded" },
    );

    const pingsByCheck = new Map<string, Array<RunPingRow>>();
    for (const row of pingRows) {
      const rows = pingsByCheck.get(row.check_id) ?? [];
      rows.push(row);
      pingsByCheck.set(row.check_id, rows);
    }

    return {
      histories: checkRows.map((check) => ({
        checkId: decodeCheckIdSync(check.id),
        runs: buildRunHistory({
          pings: (pingsByCheck.get(check.id) ?? []).map((row) => ({
            kind: row.kind,
            exitCode: row.exit_code,
            durationMs: row.duration_ms,
            priorStatus: row.prior_status,
            receivedAt: row.received_at,
          })),
          status: check.status,
          statusChangedAt: check.status_changed_at,
          limit,
        }),
      })),
    };
  });
