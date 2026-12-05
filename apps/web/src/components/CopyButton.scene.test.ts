import { describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";

import { CopyButtonMessage, CopyButtonNoDeps, CopyText, ExpireCopiedNotice } from "./CopyButton.ts";

const props = { text: "https://pigeon.example.com/ping/abc", label: "COPY" };

describe("CopyButton", () => {
  it.effect("confirms a copy, then goes back to its label", () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(CopyButtonNoDeps, props);
      s.click(HtmlLocator.role("button", { name: "COPY" }))
        .expectExact(CopyText.make({ text: props.text }))
        .resolve(CopyText, CopyButtonMessage.SucceededCopyText())
        .expect(HtmlLocator.role("button", { name: "COPIED" }))
        .toExist()
        .resolve(ExpireCopiedNotice, CopyButtonMessage.ExpiredCopiedNotice())
        .expect(HtmlLocator.role("button", { name: "COPY" }))
        .toExist();
    }),
  );

  it.effect("stays quiet when the browser refuses the clipboard", () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(CopyButtonNoDeps, props);
      s.click(HtmlLocator.role("button", { name: "COPY" }))
        .resolve(CopyText, CopyButtonMessage.FailedCopyText())
        .expectNone()
        .expect(HtmlLocator.role("button", { name: "COPY" }))
        .toExist();
    }),
  );
});
