import * as Clock from "effect/Clock";
import type * as Duration from "effect/Duration";
import * as Stream from "effect/Stream";
import { Subscription } from "effect/ui";

/**
 * Reports the current time (epoch ms) as soon as it starts, then every `interval`. Pages keep
 * the time in their Model so relative times ("3m ago") refresh between data reloads, and tests
 * send the tick message themselves.
 */
export const clockTicks = <Msg>(
  name: string,
  interval: Duration.Input,
  toMessage: (now: number) => Msg,
): Subscription.Subscription<Msg> =>
  Subscription.make(
    name,
    Stream.tick(interval).pipe(
      Stream.mapEffect(() => Clock.currentTimeMillis),
      Stream.map(toMessage),
    ),
  );
