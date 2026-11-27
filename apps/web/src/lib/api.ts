import type { PigeonClient } from "@pigeon/contract";
import { makePigeonClient } from "@pigeon/contract";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { getApiBaseUrl } from "./config.ts";

export type UnauthorizedHandler = () => void;

const sameOriginFetch: typeof globalThis.fetch = (input, init) =>
  globalThis.fetch(input, {
    ...init,
    credentials: init?.credentials ?? "same-origin",
  });

const ValidationIssueLike = Schema.Struct({
  path: Schema.optional(Schema.String),
  message: Schema.String,
});

const TaggedErrorLike = Schema.Struct({
  _tag: Schema.String,
  message: Schema.optional(Schema.String),
  issues: Schema.optional(Schema.Array(ValidationIssueLike)),
  status: Schema.optional(Schema.Number),
  response: Schema.optional(
    Schema.Struct({
      status: Schema.Number,
    }),
  ),
});

const StatusErrorLike = Schema.Struct({
  status: Schema.Number,
});

export const isUnauthorizedError = (error: unknown): boolean => {
  const tagged = Schema.decodeUnknownOption(TaggedErrorLike)(error);
  if (Option.isSome(tagged)) {
    if (tagged.value._tag === "Unauthorized") {
      return true;
    }
    if (tagged.value.status === 401 || tagged.value.response?.status === 401) {
      return true;
    }
  }

  const withStatus = Schema.decodeUnknownOption(StatusErrorLike)(error);
  if (Option.isSome(withStatus) && withStatus.value.status === 401) {
    return true;
  }

  return false;
};

export const formatApiError = (error: unknown): string => {
  const tagged = Schema.decodeUnknownOption(TaggedErrorLike)(error);
  if (Option.isSome(tagged)) {
    if (tagged.value._tag === "ValidationError" && tagged.value.issues) {
      const details = tagged.value.issues.map((issue) =>
        issue.path && issue.path.length > 0 ? `${issue.path}: ${issue.message}` : issue.message,
      );
      if (details.length > 0) {
        return details.join("; ");
      }
    }
    if (tagged.value.message && tagged.value.message.trim().length > 0) {
      return tagged.value.message;
    }
  }

  if (error instanceof Error && error.message.trim().length > 0) {
    return error.message;
  }

  return "An unexpected API error occurred.";
};

export class ApiCallError extends Error {
  readonly cause: unknown;
  readonly unauthorized: boolean;
  readonly tag: string | null;

  constructor(cause: unknown) {
    super(formatApiError(cause));
    this.name = "ApiCallError";
    this.cause = cause;
    this.unauthorized = isUnauthorizedError(cause);
    const tagged = Schema.decodeUnknownOption(TaggedErrorLike)(cause);
    this.tag = Option.isSome(tagged) ? tagged.value._tag : null;
  }
}

export interface PigeonApiRunner {
  readonly run: <A, E>(operation: (client: PigeonClient) => Effect.Effect<A, E>) => Promise<A>;
}

export const createPigeonApiRunner = (options?: {
  readonly baseUrl?: string;
  readonly fetch?: typeof globalThis.fetch;
  readonly onUnauthorized?: UnauthorizedHandler;
}): PigeonApiRunner => {
  const baseUrl = options?.baseUrl ?? getApiBaseUrl();
  const fetchImpl = options?.fetch ?? sameOriginFetch;

  const run = async <A, E>(
    operation: (client: PigeonClient) => Effect.Effect<A, E>,
  ): Promise<A> => {
    const exit = await Effect.runPromiseExit(
      Effect.gen(function* () {
        const client = yield* makePigeonClient({
          baseUrl,
          fetch: fetchImpl,
        });
        return yield* operation(client);
      }),
    );

    if (Exit.isSuccess(exit)) {
      return exit.value;
    }

    const squashed = Cause.squash(exit.cause);
    const wrapped = new ApiCallError(squashed);
    if (wrapped.unauthorized) {
      options?.onUnauthorized?.();
    }
    throw wrapped;
  };

  return { run };
};
