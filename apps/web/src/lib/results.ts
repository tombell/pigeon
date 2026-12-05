import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";

/** The latest data, kept through a failed refetch; `undefined` until the first success. */
export const valueOf = <A, E>(result: AsyncResult.AsyncResult<A, E>): A | undefined =>
  Option.getOrUndefined(AsyncResult.value(result));

/** The typed error of a failed fetch, or `undefined`. */
export const errorOf = <A, E>(result: AsyncResult.AsyncResult<A, E>): E | undefined =>
  Option.getOrUndefined(AsyncResult.error(result));

/** True until the first result arrives, which is when a page shows its skeleton. */
export const isPending = <A, E>(result: AsyncResult.AsyncResult<A, E>): boolean =>
  AsyncResult.isInitial(result);
