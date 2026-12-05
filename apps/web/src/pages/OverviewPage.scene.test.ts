import { assert, describe, it } from "@effect/vitest";
import type { Check, CheckStatus } from "@pigeon/contract";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import { Component, Router } from "effect/ui";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";

import { SplitFlap } from "#components/SplitFlap.ts";
import { ApiError } from "#lib/api.ts";

import { AppNavigation, AppRoute } from "../routes.ts";
import { childrenOf, makeCheck, makeSummary } from "../testing/fixtures.ts";
import {
  DebounceSearch,
  OverviewPageMessage,
  OverviewPageNoDeps,
  RefreshBoard,
} from "./OverviewPage.ts";

const backup = makeCheck({ id: "chk_backup", name: "Nightly backup", tags: ["db"] });
const rotate = makeCheck({ id: "chk_rotate", name: "Log rotate", status: "down" });
const checks = [backup, rotate];

const overview = (
  search: { readonly status?: CheckStatus; readonly q?: string; readonly tag?: string } = {},
) => AppRoute.Overview({ search });

/** The check names the board shows, top to bottom. */
const boardNames = (root: Parameters<typeof childrenOf>[0]) =>
  childrenOf(root, SplitFlap)
    .filter((flap) => flap.key.startsWith("name-"))
    .map(({ props }) =>
      Predicate.isObject(props) && "text" in props && Predicate.isString(props.text)
        ? props.text
        : "",
    );

/** Loads the board as the runtime would, so the page records that it has loaded once. */
const loadBoard = <S extends HtmlScene.Steps<typeof OverviewPageNoDeps>>(
  s: S,
  rows: ReadonlyArray<Check>,
  summary = makeSummary(rows),
): S =>
  s
    .keepPending("checks")
    .keepPending("summary")
    .keepPending("runs")
    .loaded("runs", { histories: [] })
    .loaded("summary", summary)
    .loaded("checks", { checks: rows });

const searchBox = HtmlLocator.role("searchbox", { name: "Filter checks" });

const unreachable = new ApiError({
  message: "Unable to reach the Pigeon API.",
  reason: "Unreachable",
  field: null,
  status: null,
});

describe("OverviewPage", () => {
  it.effect("shows a skeleton, then the board with missing checks first", () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(OverviewPageNoDeps, { route: overview() });
      s.keepPending("checks")
        .keepPending("summary")
        .keepPending("runs")
        .expect(Locator.className("skeleton-enter"))
        .toExist()
        .loaded("runs", { histories: [] })
        .loaded("summary", makeSummary(checks))
        .loaded("checks", { checks });
      assert.deepStrictEqual(boardNames(s.root), ["Log rotate", "Nightly backup"]);
      s.expect(HtmlLocator.role("button", { name: "1 MISSING" }))
        .toHaveAttribute("aria-pressed", "false")
        .expect(HtmlLocator.role("button", { name: "1 ON TIME" }))
        .toExist()
        .expect(HtmlLocator.role("button", { name: /DELAYED/ }))
        .toBeAbsent()
        .expect(HtmlLocator.role("link", { name: /Nightly backup|#db/ }))
        .toHaveAttribute("href", "/checks/chk_backup");
    }),
  );

  it.effect("filters by status through the URL and skeletons only the rows", () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(OverviewPageNoDeps, { route: overview() });
      const down = overview({ status: "down" });
      loadBoard(s, checks)
        .click(HtmlLocator.role("button", { name: "1 MISSING" }))
        .expectExact(Router.patchSearch(AppRoute, overview(), { status: "down" }))
        .resolve(Router.PatchSearch, "navigated")
        .props({ route: down })
        .keepPending("checks")
        .expect(HtmlLocator.role("button", { name: "1 MISSING" }))
        .toHaveAttribute("aria-pressed", "true")
        .expect(HtmlLocator.role("status", { name: "Loading checks" }))
        .toExist()
        .loaded("checks", { checks: [rotate] });
      assert.deepStrictEqual(boardNames(s.root), ["Log rotate"]);
      s.click(HtmlLocator.role("button", { name: "1 MISSING" }))
        .expectExact(Router.patchSearch(AppRoute, down, { status: undefined }))
        .resolve(Router.PatchSearch, "navigated");
    }),
  );

  it.effect("writes the trimmed search to the URL once typing pauses", () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(OverviewPageNoDeps, { route: overview() });
      loadBoard(s, checks)
        .type(searchBox, "back")
        .type(searchBox, "backup ")
        // Each keystroke restarts the wait.
        .expectExact(DebounceSearch.make({ text: "backup " }));
      assert.deepStrictEqual(
        s.interrupted.map((command) => command.args),
        [{ text: "back" }],
      );
      s.resolve(DebounceSearch, OverviewPageMessage.SettledSearch({ text: "backup " }))
        .expect(searchBox)
        .toHaveValue("backup ")
        .expectExact(Router.patchSearch(AppRoute, overview(), { q: "backup" }))
        .resolve(Router.PatchSearch, "navigated")
        .props({ route: overview({ q: "backup" }) })
        .loaded("checks", { checks: [backup] })
        // The box keeps the trailing space the user typed.
        .expect(searchBox)
        .toHaveValue("backup ")
        .type(searchBox, "another")
        .keepPending(DebounceSearch)
        .click("CLEAR FILTERS")
        .resolve(Router.PatchSearch, "navigated")
        .props({ route: overview() })
        .loaded("checks", { checks })
        .resolve(DebounceSearch, OverviewPageMessage.SettledSearch({ text: "another" }))
        .expectNone()
        .expect(searchBox)
        .toHaveValue("");
    }),
  );

  it.effect("filters by a row's tag without following the row's link", () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(OverviewPageNoDeps, { route: overview() });
      loadBoard(s, checks)
        .click(HtmlLocator.role("button", { name: "#db" }))
        .expectDefaultPrevented()
        .expectExact(Router.patchSearch(AppRoute, overview(), { tag: "db" }))
        .resolve(Router.PatchSearch, "navigated")
        .props({ route: overview({ tag: "db" }) })
        .loaded("checks", { checks: [backup] })
        .expect(HtmlLocator.role("button", { name: "#db" }))
        .toHaveAttribute("aria-pressed", "true")
        .click(HtmlLocator.role("button", { name: "Remove tag filter db" }))
        .expectExact(Router.patchSearch(AppRoute, overview({ tag: "db" }), { tag: undefined }))
        .resolve(Router.PatchSearch, "navigated");
    }),
  );

  it.effect("offers to reset filters that match nothing", () =>
    Effect.gen(function* () {
      const filtered = overview({ status: "paused", q: "nope" });
      const s = yield* HtmlScene.make(OverviewPageNoDeps, { route: filtered });
      loadBoard(s, [], makeSummary(checks))
        .expect(Locator.text("NO MATCHING CHECKS"))
        .toExist()
        .expect(searchBox)
        .toHaveValue("nope")
        .click("RESET FILTERS")
        .expectExact(
          Router.patchSearch(AppRoute, filtered, {
            status: undefined,
            q: undefined,
            tag: undefined,
          }),
        )
        .resolve(Router.PatchSearch, "navigated")
        .props({ route: overview() })
        .loaded("checks", { checks })
        .expect(searchBox)
        .toHaveValue("");
      assert.deepStrictEqual(boardNames(s.root), ["Log rotate", "Nightly backup"]);
    }),
  );

  it.effect("sends a new user to create their first check", () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(OverviewPageNoDeps, { route: overview() });
      loadBoard(s, [])
        .expect(Locator.text("NO CHECKS SCHEDULED"))
        .toExist()
        .expect(Locator.text("NO CHECKS"))
        .toExist()
        .click("CREATE FIRST CHECK")
        .expectExact(AppNavigation.CheckNew.push())
        .resolve(Router.Push, "navigated");
    }),
  );

  it.effect("shows a failed load with a Retry that refetches the board", () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(OverviewPageNoDeps, { route: overview() });
      s.keepPending("checks")
        .loaded("runs", { histories: [] })
        .loaded("summary", makeSummary(checks))
        .loadFailed("checks", unreachable)
        .expect(Locator.text("Unable to reach the Pigeon API."))
        .toExist()
        .click(HtmlLocator.role("button", { name: "Retry" }))
        .expectExact(RefreshBoard)
        .resolve(RefreshBoard, Component.noop);
    }),
  );

  it.effect("keeps the last board through a failed refresh", () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(OverviewPageNoDeps, { route: overview() });
      loadBoard(s, checks).loadFailed("checks", unreachable);
      assert.deepStrictEqual(boardNames(s.root), ["Log rotate", "Nightly backup"]);
      s.expect(Locator.text("Unable to reach the Pigeon API.")).toExist();
    }),
  );
});
