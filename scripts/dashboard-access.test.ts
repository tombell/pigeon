import { describe, expect, it } from "vitest";

import { dashboardAccessProps } from "./dashboard-access.ts";

const env = {
  PIGEON_AUTH_MODE: "access",
  PIGEON_DOMAIN: "Pigeon.Example.com/",
  PIGEON_ACCESS_ALLOWED_EMAILS: "you@example.com",
};

describe("dashboard Access configuration", () => {
  it("builds a self-hosted application for the canonical hostname with optional adoption", () => {
    const applicationId = "00000000-0000-4000-8000-000000000002";
    expect(dashboardAccessProps({ ...env, PIGEON_ACCESS_APP_ID: applicationId })).toMatchObject({
      applicationId,
      name: "Pigeon",
      type: "self_hosted",
      domain: "pigeon.example.com",
      policies: [{ decision: "allow", include: [{ email: "you@example.com" }] }],
    });
  });

  it("omits applicationId for a new application and defaults unset auth mode to access", () => {
    const app = dashboardAccessProps({
      PIGEON_DOMAIN: "pigeon.example.com",
      PIGEON_ACCESS_ALLOWED_EMAILS: "you@example.com",
    });
    expect(app).toMatchObject({
      applicationId: undefined,
      name: "Pigeon",
      type: "self_hosted",
      domain: "pigeon.example.com",
      policies: [{ decision: "allow", include: [{ email: "you@example.com" }] }],
    });
  });

  it("normalizes and deduplicates allowed operator emails", () => {
    const app = dashboardAccessProps({
      ...env,
      PIGEON_ACCESS_ALLOWED_EMAILS:
        " You@Example.com, ops+pigeon@sub.example.co.uk, you@example.com ",
    });
    expect(app?.policies).toMatchObject([
      {
        decision: "allow",
        include: [{ email: "you@example.com" }, { email: "ops+pigeon@sub.example.co.uk" }],
      },
    ]);
  });

  it("skips password mode, unsupported modes, and local development", () => {
    expect(dashboardAccessProps({ ...env, PIGEON_AUTH_MODE: "password" })).toBeUndefined();
    expect(
      dashboardAccessProps({
        ...env,
        PIGEON_AUTH_MODE: "PASSWORD",
        PIGEON_ACCESS_APP_ID: "existing",
      }),
    ).toBeUndefined();
    expect(dashboardAccessProps({ ...env, PIGEON_AUTH_MODE: "unknown" })).toBeUndefined();
    expect(dashboardAccessProps({ ...env, ALCHEMY_DEV: "1" })).toBeUndefined();
  });

  it.each([
    "",
    "not-an-email",
    "@example.com",
    "you@",
    "you@localhost",
    "you@.example.com",
    "you@example.com.",
    "you@example..com",
    "a@b@example.com",
    "you name@example.com",
  ])("rejects invalid email entries (%j)", (entry) => {
    expect(() =>
      dashboardAccessProps({
        ...env,
        PIGEON_ACCESS_ALLOWED_EMAILS: `you@example.com,${entry}`,
      }),
    ).toThrow("PIGEON_ACCESS_ALLOWED_EMAILS");
  });

  it("rejects incomplete or invalid Access configuration", () => {
    expect(() => dashboardAccessProps({ ...env, PIGEON_ACCESS_ALLOWED_EMAILS: undefined })).toThrow(
      "PIGEON_ACCESS_ALLOWED_EMAILS",
    );
    expect(() => dashboardAccessProps({ ...env, PIGEON_ACCESS_APP_ID: " " })).toThrow(
      "PIGEON_ACCESS_APP_ID",
    );
    expect(() => dashboardAccessProps({ ...env, PIGEON_DOMAIN: "" })).toThrow("PIGEON_DOMAIN");
    expect(() => dashboardAccessProps({ ...env, PIGEON_DOMAIN: "example.com/other" })).toThrow(
      "PIGEON_DOMAIN",
    );
  });
});
