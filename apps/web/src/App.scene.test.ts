import { assert, describe, it } from "@effect/vitest";
import { Unauthorized } from "@pigeon/contract";
import * as Cause from "effect/Cause";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import { HttpClient, HttpClientResponse } from "effect/http";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import { Query, Router } from "effect/ui";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";

import { ApiError, PigeonApi } from "#lib/api.ts";
import { BrowserLocation } from "#lib/browser.ts";
import { GetSession, request } from "#lib/queries.ts";

import {
  AppMessage,
  AppNoDeps,
  ChannelsPage,
  LoginPage,
  OverviewPage,
  ReloadPage,
  SignOut,
} from "./App.ts";
import { AppNavigation, AppRoute } from "./routes.ts";
import { childrenOf } from "./testing/fixtures.ts";

const channels = AppRoute.Channels();
const signOut = HtmlLocator.role("button", { name: "Sign out" });

describe("App", () => {
  it.effect("asks a signed-out password user to sign in, then returns them to the page", () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(AppNoDeps, { route: channels });
      s.loaded("session", { authenticated: false, mode: "password" });
      assert.deepStrictEqual(childrenOf(s.root, LoginPage), [
        { key: "login", props: { next: "/channels" } },
      ]);
      assert.deepStrictEqual(childrenOf(s.root, ChannelsPage), []);
      s.expect(signOut).toBeAbsent();
    }),
  );

  it.effect("shows sign in on /login while the session loads, keeping next", () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(AppNoDeps, {
        route: AppRoute.Login({ search: { next: "/checks/chk_1" } }),
      });
      s.keepPending("session");
      assert.deepStrictEqual(childrenOf(s.root, LoginPage), [
        { key: "login", props: { next: "/checks/chk_1" } },
      ]);
    }),
  );

  it.effect("shows a skeleton, not the page, while the session loads", () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(AppNoDeps, { route: channels });
      s.keepPending("session");
      assert.deepStrictEqual(childrenOf(s.root, ChannelsPage), []);
      assert.deepStrictEqual(childrenOf(s.root, LoginPage), []);
      s.expect(Locator.className("skeleton-enter")).toExist();
    }),
  );

  it.effect("explains Cloudflare Access instead of offering a password", () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(AppNoDeps, { route: channels });
      s.loaded("session", { authenticated: false, mode: "access" })
        .expect(HtmlLocator.role("heading", { name: "Authentication required" }))
        .toExist()
        .expect(Locator.text("Cloudflare Access authentication is required", { exact: false }))
        .toExist();
      assert.deepStrictEqual(childrenOf(s.root, LoginPage), []);
      assert.deepStrictEqual(childrenOf(s.root, ChannelsPage), []);
    }),
  );

  it.effect("shows the page for a signed-in user and signs out", () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(AppNoDeps, { route: channels });
      s.loaded("session", { authenticated: true, mode: "password" });
      assert.strictEqual(childrenOf(s.root, ChannelsPage).length, 1);
      s.expect(HtmlLocator.role("link", { name: "Channels" }))
        .toHaveAttribute("class", /bg-board-selected/)
        .click(signOut)
        .expectExact(SignOut)
        .resolve(SignOut, AppMessage.SucceededSignOut());
    }),
  );

  it.effect("keeps the page open and lets the user retry a failed logout", () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(AppNoDeps, { route: channels });
      s.loaded("session", { authenticated: true, mode: "password" }).click(signOut);
      const result = yield* SignOut.make().effect.pipe(
        Effect.provide(SignOut.layer.pipe(Layer.provide(PigeonApi.layer))),
        Effect.provideService(
          HttpClient.HttpClient,
          HttpClient.make((req) =>
            Effect.succeed(HttpClientResponse.fromWeb(req, new Response(null, { status: 503 }))),
          ),
        ),
        Effect.provideService(BrowserLocation, {
          assign: () => Effect.die("unexpected navigation"),
        }),
      );
      s.resolve(SignOut, result)
        .expect(Locator.text("Sign out failed:", { exact: false }))
        .toExist()
        .click(HtmlLocator.role("button", { name: "Retry" }))
        .expectExact(SignOut)
        .resolve(SignOut, AppMessage.SucceededSignOut());
      assert.lengthOf(childrenOf(s.root, ChannelsPage), 1);
    }),
  );

  it.effect("shows the page's skeleton while its chunk loads, and says if it fails", () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(AppNoDeps, { route: channels });
      s.loaded("session", { authenticated: true, mode: "password" })
        .childPending(ChannelsPage, "/channels")
        .expect(HtmlLocator.role("status", { name: "Loading channels" }))
        .toExist()
        .childFailure(ChannelsPage, "/channels", Cause.fail(new Error("chunk missing")))
        .expect(Locator.text("Couldn't load this page. Check your connection and reload."))
        .toExist()
        .expect(signOut)
        .toExist()
        .click(HtmlLocator.role("button", { name: "Reload" }))
        .expectExact(ReloadPage)
        .resolve(ReloadPage, undefined);
    }),
  );

  it.effect("shows the Access email instead of a sign-out button", () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(AppNoDeps, { route: channels });
      s.loaded("session", { authenticated: true, mode: "access", email: "ops@example.com" })
        .expect(Locator.text("ops@example.com"))
        .toExist()
        .expect(signOut)
        .toBeAbsent();
    }),
  );

  it.effect("unmounts the protected page on a 401 even if the session recheck fails", () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(AppNoDeps, { route: channels });
      const recheck = yield* Deferred.make<never, ApiError>();
      const signedIn = { authenticated: true, mode: "password" } as const;
      let expired = false;
      yield* Effect.gen(function* () {
        s.loaded("session", yield* GetSession.get({}));
        assert.lengthOf(childrenOf(s.root, ChannelsPage), 1);
        yield* GetSession.changes({}).pipe(
          Stream.runDrain,
          Effect.forkScoped({ startImmediately: true }),
        );

        expired = true;
        yield* request(Effect.fail(new Unauthorized({ message: "Session expired" }))).pipe(
          Effect.ignore,
        );
        const pending = yield* GetSession.peek({});
        assert.isTrue(pending.waiting);
        s.loaded("session", signedIn, { waiting: pending.waiting });
        assert.isEmpty(childrenOf(s.root, ChannelsPage));

        yield* Deferred.fail(
          recheck,
          new ApiError({
            message: "Session endpoint unavailable",
            reason: "Unreachable",
            field: null,
            status: null,
          }),
        );
        s.loadFailed("session", yield* Effect.flip(GetSession.get({})));
        assert.isEmpty(childrenOf(s.root, ChannelsPage));
        assert.deepStrictEqual(childrenOf(s.root, LoginPage), [
          { key: "login", props: { next: "/channels" } },
        ]);
      }).pipe(
        Effect.provide(
          GetSession.toLayer(() => (expired ? Deferred.await(recheck) : Effect.succeed(signedIn))),
        ),
        Effect.provide(Query.layer()),
      );
    }),
  );

  it.effect("offers to retry when the initial session check fails", () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(AppNoDeps, { route: AppRoute.Overview({ search: {} }) });
      s.loadFailed(
        "session",
        new ApiError({
          message: "Unable to reach the Pigeon API.",
          reason: "Unreachable",
          field: null,
          status: null,
        }),
      )
        .expect(Locator.text("Session check failed: Unable to reach the Pigeon API."))
        .toExist();
      assert.deepStrictEqual(childrenOf(s.root, OverviewPage), []);
      s.expect(HtmlLocator.role("button", { name: "Retry" })).toExist();
    }),
  );

  it.effect("replaces an unknown path with the board URL", () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(AppNoDeps, {
        route: AppRoute.NotFound({ params: { "*": "nope" } }),
      });
      s.keepPending("session")
        .expectExact(AppNavigation.Overview.replace())
        .resolve(Router.Replace, "navigated");
      assert.isEmpty(childrenOf(s.root, OverviewPage));
    }),
  );

  it.effect("replaces the password login URL when Access has authenticated the user", () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(AppNoDeps, { route: AppRoute.Login({ search: {} }) });
      s.loaded("session", { authenticated: true, mode: "access" })
        .expectExact(AppNavigation.Overview.replace())
        .resolve(Router.Replace, "navigated");
      assert.isEmpty(childrenOf(s.root, LoginPage));
    }),
  );
});
