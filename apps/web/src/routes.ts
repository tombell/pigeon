import { CheckId, CheckStatus } from "@pigeon/contract";
import * as Schema from "effect/Schema";
import { Route, Router } from "effect/ui";

/**
 * The dashboard's routes. `/checks/new` is listed before `/checks/:id`, which would otherwise
 * match it. Anything else falls through to `NotFound`, which the app redirects to the board.
 */
export const AppRoute = Route.union({
  // Overview filters live in the URL (`?status=down&q=backup&tag=prod`), so they survive
  // navigation. A `status` that isn't a check status is dropped from the URL.
  Overview: Route.make("/", {
    search: {
      status: Schema.optional(CheckStatus),
      q: Schema.optional(Schema.String),
      tag: Schema.optional(Schema.String),
    },
  }),
  CheckNew: Route.make("/checks/new"),
  CheckEdit: Route.make("/checks/:id/edit", { params: { id: CheckId } }),
  CheckDetail: Route.make("/checks/:id", { params: { id: CheckId } }),
  Channels: Route.make("/channels"),
  Login: Route.make("/login", { search: { next: Schema.optional(Schema.String) } }),
  NotFound: Route.make("/*"),
});
export type AppRoute = typeof AppRoute.Type;

/** The root navigates, so pages that push or replace use this wrapper. */
export const AppNavigation = Router.navigable(AppRoute);
