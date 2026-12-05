import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Random from "effect/Random";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { Subscription, UiSchema } from "effect/ui";
import { Html, HtmlSubscription } from "effect/ui/html";

import { toTileText } from "#lib/board.ts";

const FLAP_CHARS = " ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789:-";
const FLAP_INTERVAL = Duration.millis(55);

const Tile = Schema.Struct({
  char: Schema.String,
  /** How many times the tile has flipped. Each flip re-keys the tile, replaying its animation. */
  flips: Schema.Number,
});

export const SplitFlapMessage = UiSchema.TaggedEnum({
  FlippedTile: { index: Schema.Number, char: Schema.String },
  SettledText: { text: Schema.String },
  ChangedReducedMotion: { reduced: Schema.Boolean },
});
type SplitFlapMessage = typeof SplitFlapMessage.Type;

const randomChar = Random.nextIntBetween(0, FLAP_CHARS.length - 1).pipe(
  Effect.map((index) => FLAP_CHARS[index] ?? " "),
);

/**
 * One tile's flips from `from` to `to`: a few random characters, staggered left to right, then
 * the new one. A space settles in one step.
 */
const flipTile = (index: number, to: string): Stream.Stream<SplitFlapMessage> =>
  Stream.unwrap(
    Effect.gen(function* () {
      const steps = to === " " ? 1 : 3 + (yield* Random.nextIntBetween(0, 4)) + index;
      const firstDelay = Duration.millis(40 + (yield* Random.next) * 120);
      return Stream.range(1, steps).pipe(
        Stream.mapEffect((step) =>
          Effect.gen(function* () {
            yield* Effect.sleep(step === 1 ? firstDelay : FLAP_INTERVAL);
            const char = step >= steps ? to : yield* randomChar;
            return SplitFlapMessage.FlippedTile({ index, char });
          }),
        ),
      );
    }),
  );

const flipText = (from: string, to: string): Stream.Stream<SplitFlapMessage> =>
  Stream.mergeAll(
    Array.from(to, (char, index) => (from[index] === char ? Stream.empty : flipTile(index, char))),
    { concurrency: "unbounded" },
  ).pipe(Stream.concat(Stream.make(SplitFlapMessage.SettledText({ text: to }))));

const tilesOf = (text: string) => Array.from(text, (char) => ({ char, flips: 0 }));

/**
 * A fixed-width row of split-flap tiles that flips to new text when it changes. With reduced
 * motion the tiles change at once.
 */
export const SplitFlap = Html.component({
  name: "SplitFlap",
  props: Schema.Struct({ text: Schema.String, width: Schema.Number, className: Schema.String }),
  model: Schema.Struct({
    /** The text the tiles last settled on. A flip runs while it differs from the props. */
    settled: Schema.String,
    tiles: Schema.Array(Tile),
    reducedMotion: Schema.Boolean,
  }),
  message: SplitFlapMessage,
}).make({
  init: ($) => {
    const text = toTileText($.props.text, $.props.width);
    return { settled: text, tiles: tilesOf(text), reducedMotion: false };
  },
  update: {
    FlippedTile: ($, { index, char }) =>
      $.evolve({
        tiles: (tiles) => {
          const next = [...tiles];
          next[index] = { char, flips: (tiles[index]?.flips ?? 0) + 1 };
          return next;
        },
      }),
    SettledText: ($, { text }) =>
      $.evolve({
        settled: () => text,
        tiles: (tiles) =>
          Array.from(text, (char, index) => ({ char, flips: tiles[index]?.flips ?? 0 })),
      }),
    ChangedReducedMotion: ($, { reduced }) => $.evolve({ reducedMotion: () => reduced }),
  },
  subscriptions: ({ model, props }) => {
    const target = toTileText(props.text, props.width);
    return [
      HtmlSubscription.onMediaQuery("(prefers-reduced-motion: reduce)", (reduced) =>
        SplitFlapMessage.ChangedReducedMotion({ reduced }),
      ),
      !model.reducedMotion &&
        target !== model.settled &&
        Subscription.make("flip", [model.settled, target], ([from, to]) => flipText(from, to)),
    ];
  },
  view: (h, model) => {
    const target = toTileText(h.props.text, h.props.width);
    return h.span
      .class("flap-row inline-flex gap-0.5", h.props.className)
      .attr("role", "img")
      .attr("aria-label", h.props.text)
      .children(
        Array.from(target, (char, index) => {
          const tile =
            model.reducedMotion || target === model.settled ? undefined : model.tiles[index];
          return h.span
            .key(`${index}:${tile?.flips ?? 0}`)
            .class("flap-tile")
            .attr("data-flipping", (tile?.flips ?? 0) > 0 ? "true" : "false")
            .children(tile?.char ?? char);
        }),
      );
  },
});
