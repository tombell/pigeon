import type { AuthSession } from "@pigeon/contract";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { AsyncResult } from "effect/reactivity";
import * as Schema from "effect/Schema";
import { Command, Component, Router, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";

import {
  ChannelsViewSkeleton,
  CheckDetailSkeleton,
  CheckFormSkeleton,
  ChecksOverviewSkeleton,
} from "#components/Skeleton.ts";
import { Button, ButtonLink, ErrorBanner } from "#components/ui.ts";
import { formatApiError, PigeonApi } from "#lib/api.ts";
import { BrowserLocation } from "#lib/browser.ts";
import { getPublicBaseUrl } from "#lib/config.ts";
import { GetSession } from "#lib/queries.ts";
import { errorOf, valueOf } from "#lib/results.ts";

import { AppNavigation, AppRoute } from "./routes.ts";

// Each page loads from its own chunk on its first visit. These `import()`s must stay the only
// references to the page modules: a static import anywhere else pulls a page back into the entry
// chunk. Each page provides its own Layers, so they travel with it.
export const OverviewPage = Component.lazy("OverviewPage", () =>
  import("#pages/OverviewPage.ts").then((module) => module.OverviewPage),
);
export const CheckDetailPage = Component.lazy("CheckDetailPage", () =>
  import("#pages/CheckDetailPage.ts").then((module) => module.CheckDetailPage),
);
export const CheckFormPage = Component.lazy("CheckFormPage", () =>
  import("#pages/CheckFormPage.ts").then((module) => module.CheckFormPage),
);
export const ChannelsPage = Component.lazy("ChannelsPage", () =>
  import("#pages/ChannelsPage.ts").then((module) => module.ChannelsPage),
);
export const LoginPage = Component.lazy("LoginPage", () =>
  import("#pages/LoginPage.ts").then((module) => module.LoginPage),
);

/**
 * Starts loading a page's chunk when the user points at, focuses or touches a link to it, so it
 * is usually there by the click. Only the chunk: each page provides its query Layers inside its
 * own chunk, so `Router.page` can't prefetch its data from here, and the handler returns no pages.
 */
const preloadChunk =
  (page: { readonly preload: () => Promise<void> }) => (): ReadonlyArray<never> => {
    // A failed load is retried when the page mounts, which shows the error then.
    page.preload().catch(() => undefined);
    return [];
  };

const preloadPageChunks = Router.prefetch(AppRoute, {
  Overview: preloadChunk(OverviewPage),
  CheckNew: preloadChunk(CheckFormPage),
  CheckEdit: preloadChunk(CheckFormPage),
  CheckDetail: preloadChunk(CheckDetailPage),
  Channels: preloadChunk(ChannelsPage),
  // Nothing links to sign in: the app shows it in place, and sign out reloads onto it.
  Login: () => [],
  NotFound: preloadChunk(OverviewPage),
});

export const AppMessage = UiSchema.TaggedEnum({
  ChangedRoute: { route: AppRoute },
  AuthenticatedWithAccess: {},
  ClickedSignOut: {},
  SucceededSignOut: {},
  FailedSignOut: { message: Schema.String },
  ClickedReload: {},
  RetriedSession: {},
});

/** Ends the password session and reloads on the sign-in page. */
export class SignOut extends Command.Service<SignOut>()("pigeon/SignOut", { success: AppMessage }) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const { auth } = yield* PigeonApi;
      const location = yield* BrowserLocation;
      return () =>
        auth.logout().pipe(
          Effect.andThen(() => location.assign("/login")),
          Effect.match({
            onSuccess: () => AppMessage.SucceededSignOut(),
            onFailure: (error) => AppMessage.FailedSignOut({ message: formatApiError(error) }),
          }),
        );
    }),
  );
}

const NAV_LINK_CLASS = "rounded-lg px-3.5 py-2 text-sm font-medium uppercase transition";

/** The page header with navigation, the session and the New check button. */
const Shell = <M>(
  h: Html.H<M>,
  options: {
    readonly route: AppRoute;
    readonly session: AuthSession | undefined;
    readonly onSignOut: M;
  },
) => {
  const { session } = options;
  const isChannelsActive = options.route._tag === "Channels";
  const navLink = (href: string, label: string, active: boolean) =>
    h.a
      .attr("href", href)
      .class(
        NAV_LINK_CLASS,
        active
          ? "bg-board-selected text-board-ink"
          : "text-board-dim hover:bg-board-hover hover:text-board-ink",
      )
      .children(label);

  // The caller's children land in `<main>`; `forward` wraps it in the page frame.
  return h.main.class("mx-auto max-w-7xl px-4 py-6 sm:px-8 sm:py-9").forward((main) =>
    h.div.class("min-h-screen bg-board-deep font-board text-board-ink").children(
      h.header
        .class("sticky top-0 z-30 border-b border-board-edge bg-board-deep/90 backdrop-blur-md")
        .children(
          h.div
            .class(
              "mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-4 py-3.5 sm:px-8",
            )
            .children(
              h.div.class("flex items-center gap-6").children(
                h.a
                  .attr("href", AppRoute.Overview.href())
                  .class("flex items-center gap-3 text-board-ink transition hover:text-board-amber")
                  .children(
                    h.img
                      .attrs({ src: "/pigeon-icon.png", alt: "", width: "36", height: "36" })
                      .class("h-9 w-9 rounded-lg"),
                    h.span.class("text-base font-bold").children("PIGEON"),
                  ),
                h.nav
                  .attr("aria-label", "Primary")
                  .class("flex items-center gap-1.5")
                  .children(
                    navLink(AppRoute.Overview.href(), "Checks", !isChannelsActive),
                    navLink(AppRoute.Channels.href(), "Channels", isChannelsActive),
                  ),
              ),
              h.div.class("flex flex-wrap items-center gap-2.5").children(
                session?.authenticated === true &&
                  session.mode === "access" &&
                  h.span
                    .class(
                      "hidden rounded-full border border-board-edge bg-board px-3 py-1.5 text-sm text-board-ink md:inline-flex",
                    )
                    .children(session.email ?? "Cloudflare Access"),
                session?.authenticated === true &&
                  session.mode === "password" &&
                  Button(h, {
                    variant: "secondary",
                    size: "nav",
                    className: "px-3.5 font-medium",
                  })
                    .disabled(h.isRunning(SignOut))
                    .on("click", options.onSignOut)
                    .children("Sign out"),
                ButtonLink(h, AppRoute.CheckNew.href(), {
                  variant: "primary",
                  size: "nav",
                }).children("+ New check"),
              ),
            ),
        ),
      main,
    ),
  );
};

const RefreshSession = Command.make("RefreshSession", {}, () => GetSession.invalidate());

export const ReloadPage = Command.make("ReloadPage", {}, () =>
  Effect.sync(() => window.location.reload()),
);

const pageLoadFailed = (h: Html.H<typeof AppMessage.Type>) =>
  ErrorBanner(h, {
    message: "Couldn't load this page. Check your connection and reload.",
    onRetry: AppMessage.ClickedReload(),
    retryLabel: "Reload",
  });

/** Where to come back to after signing in. */
const nextAfterSignIn = (route: AppRoute): string | undefined =>
  route._tag === "Login" ? route.search.next : AppRoute.print(route);

const replaceWithOverview = () => AppNavigation.Overview.replace().pipe(Command.asNoop);

const signedInWithAccess = (result: AsyncResult.AsyncResult<AuthSession, unknown>) =>
  result._tag === "Success" &&
  !result.waiting &&
  result.value.authenticated &&
  result.value.mode === "access";

export const AppNoDeps = Html.component({
  name: "App",
  props: Schema.Struct({ route: AppRoute }),
  model: Schema.Struct({ route: AppRoute, signOutError: Schema.NullOr(Schema.String) }),
  message: AppMessage,
  // A 401 from any call refetches the session, which turns a signed-out session into the
  // sign-in page (password) or the "Authentication required" notice (Cloudflare Access).
  queries: {
    session: {
      query: GetSession,
      args: () => ({}),
      onChange: (session) =>
        signedInWithAccess(session) ? AppMessage.AuthenticatedWithAccess() : undefined,
    },
  },
}).make({
  init: ($) => {
    const initial = $.set({ route: $.props.route, signOutError: null });
    return $.props.route._tag === "NotFound" ? initial.run(replaceWithOverview()) : initial;
  },
  update: ($, message) =>
    AppMessage.match(message, {
      ChangedRoute: ({ route }) => {
        const next = $.evolve({ route: () => route });
        return route._tag === "NotFound" ||
          (route._tag === "Login" && signedInWithAccess($.queries.session))
          ? next.run(replaceWithOverview())
          : next;
      },
      AuthenticatedWithAccess: () =>
        $.model.route._tag === "Login" ? $.run(replaceWithOverview()) : $.model,
      RetriedSession: () => $.run(RefreshSession.make().pipe(Command.asNoop)),
      ClickedReload: () => $.run(ReloadPage.make().pipe(Command.asNoop)),
      ClickedSignOut: () => $.evolve({ signOutError: () => null }).run(SignOut.make()),
      SucceededSignOut: () => $.model,
      FailedSignOut: ({ message }) => $.evolve({ signOutError: () => message }),
    }),
  subscriptions: ({ model }) => [
    Router.subscription(AppRoute, model.route, (route) => AppMessage.ChangedRoute({ route })),
    preloadPageChunks,
  ],
  view: (h, { route, signOutError }) => {
    const sessionResult = h.queries.session;
    // A protected request that returns 401 invalidates the session. Only a settled
    // success can authorize a page while that request is being rechecked.
    const previous = valueOf(sessionResult);
    const sessionLoading = AsyncResult.isInitial(sessionResult) || sessionResult.waiting;
    const session =
      sessionResult._tag === "Success" && !sessionLoading
        ? sessionResult.value
        : previous && { authenticated: false, mode: previous.mode };
    const next = nextAfterSignIn(route);
    const login = () =>
      LoginPage(h, {
        key: "login",
        props: next === undefined ? {} : { next },
        // The sign-in chunk is small: show nothing while it loads rather than flash a skeleton.
        fallback: (result) =>
          result._tag === "Failure"
            ? h.main.class("mx-auto max-w-lg px-6 py-16 font-board").children(pageLoadFailed(h))
            : h.main.class("min-h-screen"),
      });

    if (
      (session?.mode === "password" && (!session.authenticated || route._tag === "Login")) ||
      (sessionLoading && route._tag === "Login")
    ) {
      return login();
    }

    const sessionError = errorOf(sessionResult);
    const key = AppRoute.printPath(route);
    const skeleton = () =>
      AppRoute.match(route, {
        CheckNew: () => CheckFormSkeleton(h, false),
        CheckEdit: () => CheckFormSkeleton(h, true),
        CheckDetail: () => CheckDetailSkeleton(h),
        Channels: () => ChannelsViewSkeleton(h),
        Overview: () => ChecksOverviewSkeleton(h),
        Login: () => ChecksOverviewSkeleton(h),
        NotFound: () => ChecksOverviewSkeleton(h),
      });

    // While a page's chunk loads it shows the same skeleton as while its data loads.
    const fallback = (
      result: AsyncResult.Initial<never, unknown> | AsyncResult.Failure<never, unknown>,
    ) => (result._tag === "Failure" ? pageLoadFailed(h) : skeleton());
    const page = () =>
      AppRoute.match(route, {
        CheckNew: () => CheckFormPage(h, { key, props: { checkId: null }, fallback }),
        CheckEdit: ({ params }) =>
          CheckFormPage(h, { key, props: { checkId: params.id }, fallback }),
        CheckDetail: ({ params }) =>
          CheckDetailPage(h, {
            key,
            props: { id: params.id, publicBaseUrl: getPublicBaseUrl() },
            fallback,
          }),
        Channels: () => ChannelsPage(h, { key, fallback }),
        Overview: (overview) => OverviewPage(h, { key, props: { route: overview }, fallback }),
        Login: () => ChecksOverviewSkeleton(h),
        NotFound: () => ChecksOverviewSkeleton(h),
      });
    return Shell(h, { route, session, onSignOut: AppMessage.ClickedSignOut() }).children(
      signOutError !== null &&
        h.div.class("mb-6").children(
          ErrorBanner(h, {
            message: `Sign out failed: ${signOutError}`,
            onRetry: AppMessage.ClickedSignOut(),
          }),
        ),
      sessionError !== undefined &&
        h.div.class("mb-6").children(
          ErrorBanner(h, {
            message: `Session check failed: ${sessionError.message}`,
            onRetry: AppMessage.RetriedSession(),
          }),
        ),
      sessionLoading
        ? skeleton()
        : session !== undefined && !session.authenticated
          ? h.section
              .class(
                "mx-auto max-w-lg rounded-2xl border border-board-amber/30 bg-board-amber/10 p-6 text-sm text-board-amber",
              )
              .children(
                h.h1
                  .class("text-base font-semibold text-board-amber")
                  .children("Authentication required"),
                h.p
                  .class("mt-2 leading-6")
                  .children(
                    session.mode === "access"
                      ? "Cloudflare Access authentication is required to view and manage checks. Ensure you are accessing Pigeon through your Cloudflare Access-protected hostname."
                      : "Authentication is not configured. Check PIGEON_AUTH_MODE and credentials in your deployment configuration.",
                  ),
              )
          : session?.authenticated && page(),
    );
  },
});

/** The app with its session query and sign-out wired to the API. */
export const App = AppNoDeps.pipe(
  Component.provide(
    Layer.mergeAll(GetSession.layer, SignOut.layer).pipe(
      Layer.provide([PigeonApi.layer, BrowserLocation.layer]),
    ),
  ),
);
