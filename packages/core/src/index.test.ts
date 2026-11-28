import { describe, expect, it } from "vitest";

import { SERVICE_NAME } from "./index.ts";

describe("@pigeon/core smoke test", () => {
  it("exports service metadata", () => {
    expect(SERVICE_NAME).toBe("pigeon");
  });
});
