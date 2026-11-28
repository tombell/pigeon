import { CheckId, MAX_PING_BODY_BYTES, PingKeyNotFound } from "@pigeon/contract";
import type { PingResponse } from "@pigeon/contract";
import { applyPing, formatUtcTimestamp, toUtcDateTime } from "@pigeon/core";
import type { CheckState, PingEvent } from "@pigeon/core";
import * as Effect from "effect/Effect";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import type { CheckRow } from "./checks.ts";
import {
  CHECK_SELECT_COLUMNS,
  generateIncidentId,
  generatePingId,
  rowToScheduleConfig,
} from "./checks.ts";
import type { DbClient, NotifierService } from "./notifications/index.ts";

const textEncoder = new TextEncoder();
const decodeCheckIdSync = Schema.decodeUnknownSync(CheckId);

const MAX_USER_AGENT_CHARS = 512;

/**
 * Truncates a ping body snippet so its UTF-8 byte length never exceeds
 * `maxBytes` (default 10,240 bytes / 10 KB, matching the D1 `pings.body` CHECK
 * constraint) without splitting multi-byte characters or UTF-16 surrogate pairs.
 *
 * Returns `null` when the body is empty.
 */
export const truncatePingBody = (
  raw: string | null | undefined,
  maxBytes: number = MAX_PING_BODY_BYTES,
): string | null => {
  if (!raw || raw.length === 0) {
    return null;
  }

  if (textEncoder.encode(raw).byteLength <= maxBytes) {
    return raw;
  }

  // Binary search for the largest UTF-16 prefix whose UTF-8 encoding fits in
  // `maxBytes`, then step back one code unit if the cut splits a surrogate pair.
  let low = 0;
  let high = raw.length;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    const candidate = raw.slice(0, mid);
    if (textEncoder.encode(candidate).byteLength <= maxBytes) {
      low = mid;
    } else {
      high = mid - 1;
    }
  }

  let end = low;
  if (end > 0) {
    const lastCodeUnit = raw.charCodeAt(end - 1);
    if (lastCodeUnit >= 0xd8_00 && lastCodeUnit <= 0xdb_ff) {
      end -= 1;
    }
  }

  const truncated = raw.slice(0, end);
  return truncated.length > 0 ? truncated : null;
};

/**
 * Extracts the client IP address from Cloudflare / proxy headers or the
 * underlying HTTP request metadata.
 */
export const extractClientIp = (req: HttpServerRequest.HttpServerRequest): string | null => {
  const cfIp = req.headers["cf-connecting-ip"];
  if (typeof cfIp === "string" && cfIp.trim().length > 0) {
    return cfIp.trim();
  }

  const forwarded = req.headers["x-forwarded-for"];
  if (typeof forwarded === "string" && forwarded.trim().length > 0) {
    const first = forwarded.split(",")[0]?.trim();
    if (first && first.length > 0) {
      return first;
    }
  }

  if (Option.isSome(req.remoteAddress)) {
    const addr = req.remoteAddress.value.trim();
    if (addr.length > 0) {
      return addr;
    }
  }

  return null;
};

/**
 * Extracts and bounds the User-Agent header for ping diagnostics.
 */
export const extractUserAgent = (req: HttpServerRequest.HttpServerRequest): string | null => {
  const ua = req.headers["user-agent"];
  if (typeof ua !== "string") {
    return null;
  }
  const trimmed = ua.trim();
  if (trimmed.length === 0) {
    return null;
  }
  return trimmed.length <= MAX_USER_AGENT_CHARS ? trimmed : trimmed.slice(0, MAX_USER_AGENT_CHARS);
};

export interface IngestPingInput<R> {
  readonly db: DbClient<R>;
  readonly notifier: NotifierService<R>;
  readonly pingKey: string;
  readonly event: PingEvent;
  readonly body?: string | null;
  readonly remoteIp?: string | null;
  readonly userAgent?: string | null;
  readonly now?: Date | string;
  /**
   * Optional background scheduler (e.g. Cloudflare Workers `ctx.waitUntil`) used
   * to offload alert notifications so ping responses are not stalled by slow
   * webhooks. When omitted (e.g. in unit tests), notifications run inline.
   */
  readonly waitUntil?: (effect: Effect.Effect<unknown, never, R>) => Effect.Effect<void, never, R>;
}

const rowToCheckState = (row: CheckRow): Effect.Effect<CheckState, never> =>
  Effect.gen(function* () {
    const lastPingAt =
      row.last_ping_at !== null ? yield* toUtcDateTime(row.last_ping_at).pipe(Effect.orDie) : null;
    const lastStartAt =
      row.last_start_at !== null
        ? yield* toUtcDateTime(row.last_start_at).pipe(Effect.orDie)
        : null;
    const nextDeadlineAt =
      row.next_deadline_at !== null
        ? yield* toUtcDateTime(row.next_deadline_at).pipe(Effect.orDie)
        : null;

    return {
      status: row.status,
      schedule: rowToScheduleConfig(row),
      lastPingAt,
      lastStartAt,
      nextDeadlineAt,
      currentIncidentId: row.current_incident_id,
    };
  });

/**
 * Public ping ingestion hot path designed to stay well inside the Cloudflare
 * Workers Free 10 ms CPU budget:
 *
 * 1. One indexed lookup on `checks(ping_key)` via `idx_checks_ping_key`.
 * 2. Pure state transition + next deadline calculation via `@pigeon/core`'s
 *    `applyPing` (period or timezone-aware cron).
 * 3. One `INSERT INTO pings` (recording kind, exit code, duration, capped
 *    <= 10 KB body snippet, IP, and user-agent).
 * 4. One primary-key `UPDATE checks` (skipped for `paused` checks so they
 *    record diagnostics without resuming or moving `next_deadline_at`).
 * 5. Outbound notification via `Notifier` only on incident transitions
 *    (recovery from `down`, or explicit fail / non-zero exit code into `down`).
 *
 * Never runs the due-check sweep or any full-table scans on the ping path.
 */
export const ingestPing = <R>(
  input: IngestPingInput<R>,
): Effect.Effect<PingResponse, PingKeyNotFound, R> =>
  Effect.gen(function* () {
    const checkRow = yield* input.db
      .prepare(`SELECT ${CHECK_SELECT_COLUMNS} FROM checks WHERE ping_key = ?`)
      .bind(input.pingKey)
      .first<CheckRow>();

    if (!checkRow) {
      return yield* Effect.fail(
        new PingKeyNotFound({
          pingKey: input.pingKey,
          message: "Ping key not found",
        }),
      );
    }

    const nowUtc = yield* toUtcDateTime(input.now ?? new Date()).pipe(Effect.orDie);
    const nowIso = formatUtcTimestamp(nowUtc);

    const state = yield* rowToCheckState(checkRow);
    const transition = yield* applyPing(state, input.event, nowUtc).pipe(Effect.orDie);

    const pingId = generatePingId();
    const exitCode = input.event.kind === "exit_code" ? input.event.exitCode : null;
    const truncatedBody = truncatePingBody(input.body);
    const remoteIp = input.remoteIp ?? null;
    const userAgent = input.userAgent ?? null;

    const insertPingStmt = input.db
      .prepare(
        `INSERT INTO pings (
           id, check_id, received_at, kind, exit_code, duration_ms, body, remote_addr, user_agent,
           prior_status
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        pingId,
        checkRow.id,
        nowIso,
        input.event.kind,
        exitCode,
        transition.durationMs,
        truncatedBody,
        remoteIp,
        userAgent,
        checkRow.status,
      );

    if (!transition.changed) {
      // Always persist the ping row (including for paused checks, for diagnostics).
      yield* insertPingStmt.run();
    } else {
      const nextLastPingAt =
        transition.lastPingAt !== null ? formatUtcTimestamp(transition.lastPingAt) : null;
      const nextLastStartAt =
        transition.lastStartAt !== null ? formatUtcTimestamp(transition.lastStartAt) : null;
      const nextDeadlineAt =
        transition.nextDeadlineAt !== null ? formatUtcTimestamp(transition.nextDeadlineAt) : null;

      // Explicit fails set `next_deadline_at = NULL` (matching the D1 invariant
      // for `down` checks) and open a fresh incident ID when transitioning into
      // `down` from a non-down state.
      const nextIncidentId =
        transition.nextStatus === "down"
          ? transition.alert === "down"
            ? generateIncidentId()
            : checkRow.current_incident_id
          : transition.nextStatus === "up"
            ? null
            : checkRow.current_incident_id;

      const statusChangedAt =
        transition.nextStatus !== transition.previousStatus ? nowIso : checkRow.status_changed_at;

      const updateCheckStmt = input.db
        .prepare(
          `UPDATE checks
           SET status = ?,
               last_ping_at = ?,
               last_start_at = ?,
               next_deadline_at = ?,
               current_incident_id = ?,
               status_changed_at = ?,
               updated_at = ?
           WHERE id = ?`,
        )
        .bind(
          transition.nextStatus,
          nextLastPingAt,
          nextLastStartAt,
          nextDeadlineAt,
          nextIncidentId,
          statusChangedAt,
          nowIso,
          checkRow.id,
        );

      yield* input.db.batch([insertPingStmt, updateCheckStmt]);

      const checkId = decodeCheckIdSync(checkRow.id);

      const notifyEffect =
        transition.alert === "recovery"
          ? input.notifier.notifyCheck({
              check: {
                id: checkId,
                name: checkRow.name,
                status: "up",
                lastPingAt: nextLastPingAt,
                nextDeadlineAt,
                currentIncidentId: transition.resolvedIncidentId,
              },
              event: "recovery",
              incidentId: transition.resolvedIncidentId,
              occurredAt: nowIso,
              exitCode,
              pingSnippet: truncatedBody,
            })
          : transition.alert === "down"
            ? input.notifier.notifyCheck({
                check: {
                  id: checkId,
                  name: checkRow.name,
                  status: "down",
                  lastPingAt: nextLastPingAt,
                  nextDeadlineAt: null,
                  currentIncidentId: nextIncidentId,
                },
                event: "fail",
                incidentId: nextIncidentId,
                occurredAt: nowIso,
                exitCode,
                pingSnippet: truncatedBody,
              })
            : null;

      if (notifyEffect) {
        if (input.waitUntil) {
          yield* input.waitUntil(notifyEffect);
        } else {
          yield* notifyEffect;
        }
      }
    }

    return input.event.kind === "exit_code"
      ? {
          ok: true,
          pingKey: input.pingKey,
          kind: "exit_code",
          exitCode: input.event.exitCode,
          receivedAt: nowIso,
        }
      : {
          ok: true,
          pingKey: input.pingKey,
          kind: input.event.kind,
          receivedAt: nowIso,
        };
  });

/**
 * Convenience wrapper for HTTP ping handlers that reads request metadata
 * (optional text body, client IP, User-Agent) and invokes `ingestPing`.
 */
export const handleHttpPing = <R>(params: {
  readonly db: DbClient<R>;
  readonly notifier: NotifierService<R>;
  readonly pingKey: string;
  readonly event: PingEvent;
  readonly readBody: boolean;
  readonly now?: () => Date;
  readonly waitUntil?: (effect: Effect.Effect<unknown, never, R>) => Effect.Effect<void, never, R>;
}): Effect.Effect<PingResponse, PingKeyNotFound, HttpServerRequest.HttpServerRequest | R> =>
  Effect.gen(function* () {
    const req = yield* HttpServerRequest.HttpServerRequest;
    const rawBody = params.readBody ? yield* req.text.pipe(Effect.orElseSucceed(() => "")) : "";

    return yield* ingestPing({
      db: params.db,
      notifier: params.notifier,
      pingKey: params.pingKey,
      event: params.event,
      body: rawBody,
      remoteIp: extractClientIp(req),
      userAgent: extractUserAgent(req),
      now: params.now?.(),
      waitUntil: params.waitUntil,
    });
  });
