import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";

import { SplitFlap, SplitFlapMessage } from "./SplitFlap.ts";

const REDUCED_MOTION = "(prefers-reduced-motion: reduce)";
/** The flip from "UP" to "DOWN", keyed by the text it flips from and to. */
const FLIP = `flip:"UP  ","DOWN"`;
const isFlipping = (s: { subscriptions: ReadonlyArray<string> }) =>
  s.subscriptions.some((key) => key.startsWith("flip:"));
const tiles = (s: { all: (locator: Locator.Locator) => ReadonlyArray<Locator.Node> }) =>
  s
    .all(Locator.className("flap-tile"))
    .map((tile) => Locator.textOf(tile))
    .join("");

describe("SplitFlap", () => {
  it.effect("pads text to its width and names it for screen readers", () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(SplitFlap, { text: "Up", width: 4, className: "" });
      s.expect(HtmlLocator.role("img", { name: "Up" })).toExist();
      assert.strictEqual(tiles(s), "UP  ");
      assert.isFalse(isFlipping(s));
    }),
  );

  it.effect("flips tile by tile to new text", () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(SplitFlap, { text: "UP", width: 4, className: "" });
      s.props((props) => ({ ...props, text: "DOWN" }));
      assert.isTrue(isFlipping(s));
      // Until a tile flips it shows the old character.
      assert.strictEqual(tiles(s), "UP  ");
      s.subscription(FLIP, SplitFlapMessage.FlippedTile({ index: 0, char: "D" }))
        .expect(Locator.attr("data-flipping", "true"))
        .toHaveCount(1)
        .subscription(FLIP, SplitFlapMessage.SettledText({ text: "DOWN" }));
      assert.strictEqual(tiles(s), "DOWN");
      assert.isFalse(isFlipping(s));
    }),
  );

  it.effect("restores settled text when a flip is interrupted by the original target", () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(SplitFlap, { text: "UP", width: 4, className: "" });
      s.props((props) => ({ ...props, text: "DOWN" })).subscription(
        FLIP,
        SplitFlapMessage.FlippedTile({ index: 0, char: "X" }),
      );
      assert.strictEqual(tiles(s), "XP  ");
      s.props((props) => ({ ...props, text: "UP" }));
      assert.strictEqual(tiles(s), "UP  ");
      assert.isFalse(isFlipping(s));
    }),
  );

  it.effect("changes at once with reduced motion", () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(SplitFlap, { text: "UP", width: 4, className: "" });
      s.mediaQuery(REDUCED_MOTION, true).props((props) => ({ ...props, text: "DOWN" }));
      assert.strictEqual(tiles(s), "DOWN");
      assert.isFalse(isFlipping(s));
    }),
  );
});
