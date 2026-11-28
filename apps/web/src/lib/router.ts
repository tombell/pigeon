import { createRouter, getPagePath } from "@nanostores/router";
import { computed } from "nanostores";

/**
 * App routes. Order matters: `/checks/new` must come before `/checks/:id`, which would
 * otherwise match it. The router also intercepts clicks on same-origin `<a href>` links, so
 * plain anchors navigate without a full page load (modifier-clicks still open new tabs).
 */
export const $router = createRouter({
  overview: "/",
  checkNew: "/checks/new",
  checkEdit: "/checks/:id/edit",
  checkDetail: "/checks/:id",
  channels: "/channels",
  login: "/login",
});

export type AppPage = NonNullable<ReturnType<typeof $router.get>>;

export const paths = {
  overview: (search?: Record<string, string>) => getPagePath($router, "overview", {}, search),
  checkNew: () => getPagePath($router, "checkNew"),
  checkDetail: (id: string) => getPagePath($router, "checkDetail", { id }),
  checkEdit: (id: string) => getPagePath($router, "checkEdit", { id }),
  channels: () => getPagePath($router, "channels"),
};

export const navigate = (path: string, options?: { readonly replace?: boolean }): void => {
  $router.open(path, options?.replace);
};

/** The check id in the current URL, or `null` on pages without one. */
export const $currentCheckId = computed($router, (page) =>
  page?.route === "checkDetail" || page?.route === "checkEdit" ? page.params.id : null,
);
