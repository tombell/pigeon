import { useCallback, useEffect, useState } from "preact/hooks";

export type AppRoute =
  | { readonly kind: "overview" }
  | { readonly kind: "check-new" }
  | { readonly kind: "check-detail"; readonly id: string }
  | { readonly kind: "check-edit"; readonly id: string }
  | { readonly kind: "channels" }
  | { readonly kind: "login" };

export interface AppRouteState {
  readonly pathname: string;
  readonly route: AppRoute;
  readonly navigate: (to: string, options?: { readonly replace?: boolean }) => void;
}

export const matchRoute = (pathname: string): AppRoute => {
  const clean = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;

  if (clean === "/login") {
    return { kind: "login" };
  }
  if (clean === "/channels") {
    return { kind: "channels" };
  }
  if (clean === "/checks/new") {
    return { kind: "check-new" };
  }

  const editMatch = /^\/checks\/([^/]+)\/edit$/.exec(clean);
  if (editMatch?.[1]) {
    return { kind: "check-edit", id: decodeURIComponent(editMatch[1]) };
  }

  const detailMatch = /^\/checks\/([^/]+)$/.exec(clean);
  if (detailMatch?.[1]) {
    return { kind: "check-detail", id: decodeURIComponent(detailMatch[1]) };
  }

  return { kind: "overview" };
};

export const navigateTo = (to: string, options?: { readonly replace?: boolean }): void => {
  if (typeof window === "undefined") {
    return;
  }
  if (options?.replace) {
    window.history.replaceState(null, "", to);
  } else {
    window.history.pushState(null, "", to);
  }
  window.dispatchEvent(new PopStateEvent("popstate"));
};

export const useAppRoute = (): AppRouteState => {
  const [pathname, setPathname] = useState<string>(() =>
    typeof window !== "undefined" ? window.location.pathname : "/",
  );

  useEffect(() => {
    const onPopState = () => {
      setPathname(window.location.pathname);
    };
    window.addEventListener("popstate", onPopState);
    return () => {
      window.removeEventListener("popstate", onPopState);
    };
  }, []);

  const navigate = useCallback((to: string, options?: { readonly replace?: boolean }) => {
    navigateTo(to, options);
  }, []);

  return {
    pathname,
    route: matchRoute(pathname),
    navigate,
  };
};
