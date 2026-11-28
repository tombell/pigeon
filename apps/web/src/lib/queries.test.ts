import { CheckId } from "@pigeon/contract";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vitest";

import { ApiCallError, createPigeonApiRunner } from "./api.ts";
import { shouldRetryQuery } from "./queries.ts";

const runnerResponding = (respond: () => Promise<Response>) =>
  createPigeonApiRunner({ baseUrl: "https://pigeon.example.com", fetch: respond });

const failureOf = (promise: Promise<unknown>): Promise<ApiCallError> =>
  promise.then(
    () => {
      throw new Error("Expected the request to fail");
    },
    (error: unknown) => {
      if (!(error instanceof ApiCallError)) {
        throw new Error("Expected an ApiCallError", { cause: error });
      }
      return error;
    },
  );

describe("query retry policy", () => {
  it("does not retry a missing check", async () => {
    const runner = runnerResponding(async () =>
      Response.json(
        { _tag: "CheckNotFound", checkId: "chk_gone", message: "Check chk_gone not found" },
        { status: 404 },
      ),
    );
    const id = Schema.decodeUnknownSync(CheckId)("chk_gone");
    const error = await failureOf(runner.run((client) => client.checks.get({ params: { id } })));

    expect(shouldRetryQuery(0, error)).toBe(false);
  });

  it("retries network failures a bounded number of times", async () => {
    const runner = runnerResponding(() => Promise.reject(new TypeError("Failed to fetch")));
    const error = await failureOf(runner.run((client) => client.checks.list({ query: {} })));

    expect(shouldRetryQuery(0, error)).toBe(true);
    expect(shouldRetryQuery(2, error)).toBe(false);
  });
});
