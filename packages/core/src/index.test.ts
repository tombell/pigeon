import { describe, expect, it } from "vitest";

import { isAlertableStatus, SERVICE_NAME } from "./index.ts";

describe("@pigeon/core smoke test", () => {
  it("exports service metadata", () => {
    expect(SERVICE_NAME).toBe("pigeon");
  });

  it("identifies down checks as alertable", () => {
    expect(isAlertableStatus("down")).toBe(true);
    expect(isAlertableStatus("up")).toBe(false);
    expect(isAlertableStatus("grace")).toBe(false);
  });
});
