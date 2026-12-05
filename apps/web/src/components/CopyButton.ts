import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Command, Component, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";

import { copyTextToClipboard } from "#lib/format.ts";

import { Button } from "./ui.ts";

export const CopyButtonMessage = UiSchema.TaggedEnum({
  ClickedCopy: {},
  SucceededCopyText: {},
  FailedCopyText: {},
  ExpiredCopiedNotice: {},
});

/** Writes text to the clipboard. A refused write is ignored, like the old button did. */
export class CopyText extends Command.Service<CopyText>()("pigeon/CopyText", {
  args: { text: Schema.String },
  success: CopyButtonMessage,
}) {
  static readonly layer = this.toLayer(({ text }) =>
    Effect.promise(() => copyTextToClipboard(text)).pipe(
      Effect.map((ok) =>
        ok ? CopyButtonMessage.SucceededCopyText() : CopyButtonMessage.FailedCopyText(),
      ),
    ),
  );
}

/** Hides COPIED again. `switch` restarts the wait when the button is pressed again. */
export const ExpireCopiedNotice = Command.make("ExpireCopiedNotice", { mode: "switch" }, () =>
  Effect.sleep("1500 millis").pipe(Effect.as(CopyButtonMessage.ExpiredCopiedNotice())),
);

export const CopyButtonNoDeps = Html.component({
  name: "CopyButton",
  props: Schema.Struct({ text: Schema.String, label: Schema.String }),
  model: Schema.Struct({ copied: Schema.Boolean }),
  message: CopyButtonMessage,
}).make({
  init: () => ({ copied: false }),
  update: {
    ClickedCopy: ($) => $.run(CopyText.make({ text: $.props.text })),
    SucceededCopyText: ($) => $.evolve({ copied: true }).run(ExpireCopiedNotice.make()),
    FailedCopyText: ($) => $.model,
    ExpiredCopiedNotice: ($) => $.evolve({ copied: false }),
  },
  view: (h, { copied }) =>
    Button(h, { variant: "primary", size: "sm", className: "flex-none px-3" })
      .on("click", CopyButtonMessage.ClickedCopy())
      .children(copied ? "COPIED" : h.props.label),
});

/** Amber copy-to-clipboard button that briefly confirms with COPIED. */
export const CopyButton = CopyButtonNoDeps.pipe(Component.provide(CopyText.layer));
