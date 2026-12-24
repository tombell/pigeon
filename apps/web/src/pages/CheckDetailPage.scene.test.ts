import { assert, describe, it } from "@effect/vitest";
import { CheckId } from "@pigeon/contract";
import * as Effect from "effect/Effect";
import { Component, Router } from "effect/ui";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";

import { FlightLogRow } from "#components/flight-log/FlightLogRow.ts";
import { ApiError } from "#lib/api.ts";
import { buildCrontabSnippet } from "#lib/snippets.ts";

import { AppNavigation } from "../routes.ts";
import { childrenOf, makeChannel, makeCheck, makePing } from "../testing/fixtures.ts";
import {
  CheckDetailPageMessage,
  CheckDetailPageNoDeps,
  DeleteCheck,
  RefreshCheck,
  TogglePause,
} from "./CheckDetailPage.ts";

const BASE_URL = "https://pigeon.example.com";
const check = makeCheck({ id: "chk_1", name: "Nightly backup", channelIds: ["chn_1"] });
const props = { id: CheckId.make("chk_1"), publicBaseUrl: BASE_URL };
const channels = { channels: [makeChannel({ id: "chn_1", name: "Ops webhook" })] };
const firstPage = {
  pings: [makePing({ id: "png_2" }), makePing({ id: "png_1", kind: "start" })],
  nextCursor: "cursor-2",
};

type DetailScene = HtmlScene.Steps<typeof CheckDetailPageNoDeps>;

/** Loads the page as the runtime would, so it records that it has loaded once. */
const loadPage = <S extends DetailScene>(s: S, pages = [firstPage]): S =>
  s
    .keepPending("check")
    .keepPending("pings")
    .keepPending("channels")
    .loaded("check", check)
    .loaded("channels", channels)
    .loaded("pings", pages);

const pingRows = (s: DetailScene) => childrenOf(s.root, FlightLogRow).map((row) => row.key);

const button = (name: string) => HtmlLocator.role("button", { name });

describe("CheckDetailPage", () => {
  it.effect("shows the check, its ping URL, channels and history", () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(CheckDetailPageNoDeps, props);
      s.expect(HtmlLocator.role("region", { name: "Flight log for Nightly backup" })).toBeAbsent();
      loadPage(s)
        .expect(HtmlLocator.role("region", { name: "Flight log for Nightly backup" }))
        .toExist()
        .expect(Locator.tag("code"))
        .toHaveText(`${BASE_URL}/ping/pingkey123`)
        .expect(Locator.text("Ops webhook", { exact: false }))
        .toExist()
        .expect(button("PAUSE"))
        .toBeDisabled(false);
      assert.deepStrictEqual(pingRows(s), ["png_2", "png_1"]);
    }),
  );

  it.effect("switches integration snippets", () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(CheckDetailPageNoDeps, props);
      const crontab = HtmlLocator.role("button", { name: "CRONTAB", hidden: true });
      loadPage(s)
        .click(crontab)
        .expect(crontab)
        .toHaveAttribute("aria-pressed", "true")
        .expect(Locator.tag("pre"))
        // `toHaveText` collapses whitespace, line breaks included.
        .toHaveText(buildCrontabSnippet(BASE_URL, check).replaceAll(/\s+/g, " "));
    }),
  );

  it.effect("pauses the check and disables the button while it does", () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(CheckDetailPageNoDeps, props);
      loadPage(s)
        .click(button("PAUSE"))
        .expectExact(TogglePause.make({ check }))
        .expect(button("PAUSING…"))
        .toBeDisabled()
        .resolve(TogglePause, CheckDetailPageMessage.SucceededTogglePause())
        // The refetched check comes back paused.
        .loaded("check", { ...check, status: "paused" })
        .expect(button("RESUME"))
        .toBeDisabled(false);
    }),
  );

  it.effect("reports a failed pause", () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(CheckDetailPageNoDeps, props);
      loadPage(s)
        .click(button("PAUSE"))
        .resolve(TogglePause, CheckDetailPageMessage.FailedTogglePause({ message: "Nope." }))
        .expect(Locator.text("Nope."))
        .toExist();
    }),
  );

  it.effect("filters the history by kind, skeletoning only the pings", () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(CheckDetailPageNoDeps, props);
      loadPage(s)
        .click(button("FAILED"))
        .keepPending("pings")
        .expect(HtmlLocator.role("region", { name: "Flight log for Nightly backup" }))
        .toExist()
        .expect(button("FAILED"))
        .toHaveAttribute("aria-pressed", "true")
        .loaded("pings", [{ pings: [], nextCursor: null }])
        .expect(Locator.text("NO MATCHING PINGS"))
        .toExist();
      assert.deepStrictEqual(s.queryInfo.find((query) => query.name === "pings")?.args, {
        checkId: "chk_1",
        kind: "fail",
      });
    }),
  );

  it.effect("loads older pings until there are none left", () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(CheckDetailPageNoDeps, props);
      loadPage(s)
        .click(button("LOAD OLDER PINGS"))
        .expect(button("LOADING…"))
        .toBeDisabled()
        .loadedMore("pings", { pings: [makePing({ id: "png_0" })], nextCursor: null })
        .expect(button("LOAD OLDER PINGS"))
        .toBeAbsent();
      assert.deepStrictEqual(pingRows(s), ["png_2", "png_1", "png_0"]);
    }),
  );

  it.effect("asks before deleting, then returns to the board", () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(CheckDetailPageNoDeps, props);
      loadPage(s)
        .expect(HtmlLocator.role("dialog"))
        .toBeAbsent()
        .click(button("DELETE"))
        .expect(HtmlLocator.role("heading", { name: "Delete check?" }))
        .toExist()
        .click(button("Cancel"))
        .expect(HtmlLocator.role("heading", { name: "Delete check?" }))
        .toBeAbsent()
        .click(button("DELETE"))
        .click(button("Delete check"))
        .expectExact(DeleteCheck.make({ id: props.id }))
        .expect(button("Deleting…"))
        .toBeDisabled()
        .resolve(DeleteCheck, CheckDetailPageMessage.SucceededDeleteCheck())
        .expectExact(AppNavigation.Overview.replace())
        .resolve(Router.Replace, "navigated");
    }),
  );

  it.effect("shows a missing check with a way back and a Retry", () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(CheckDetailPageNoDeps, props);
      loadPage(s)
        .loadFailed(
          "check",
          new ApiError({
            message: "Check chk_1 not found",
            reason: "CheckNotFound",
            field: null,
            status: null,
          }),
        )
        .expect(button("DELETE"))
        .toBeAbsent()
        .expect(button("PAUSE"))
        .toBeAbsent()
        .expect(Locator.text("Check chk_1 not found"))
        .toExist()
        .expect(HtmlLocator.role("link", { name: "← ARRIVALS" }))
        .toHaveAttribute("href", "/")
        .click(button("Retry"))
        .expectExact(RefreshCheck)
        .resolve(RefreshCheck, Component.noop);
    }),
  );
});
