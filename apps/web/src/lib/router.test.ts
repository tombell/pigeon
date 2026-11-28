import { describe, expect, it } from "vitest";

import { $currentCheckId, $router } from "./router.ts";
import { $checkListFilters, overviewSearch } from "./stores.ts";

describe("router", () => {
  it("routes /checks/new to the form rather than a check called 'new'", () => {
    $router.open("/checks/new");
    expect($router.get()?.route).toBe("checkNew");
    expect($currentCheckId.get()).toBeNull();
  });

  it("exposes the check id on detail and edit pages", () => {
    $router.open("/checks/chk%201");
    expect($router.get()?.route).toBe("checkDetail");
    expect($currentCheckId.get()).toBe("chk 1");

    $router.open("/checks/chk_2/edit");
    expect($router.get()?.route).toBe("checkEdit");
    expect($currentCheckId.get()).toBe("chk_2");
  });

  it("reads overview filters from the URL and ignores unknown statuses", () => {
    $router.open("/?status=down&q=%20backup%20&tag=%20prod%20");
    expect($checkListFilters.get()).toEqual({ status: "down", search: "backup", tag: "prod" });
    expect(overviewSearch({ status: "down", search: "backup", tag: "prod" })).toEqual({
      status: "down",
      q: "backup",
      tag: "prod",
    });

    $router.open("/?status=sideways");
    expect($checkListFilters.get()).toEqual({
      status: undefined,
      search: undefined,
      tag: undefined,
    });
  });
});
