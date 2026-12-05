import { describe, expect, it } from "vitest";

import { pingAccessProps } from "./ping-access.ts";

const env = { PIGEON_DOMAIN: "Pigeon.Example.com/", PIGEON_PING_ALLOWED_IP: "203.0.113.42" };

describe("ping Access configuration", () => {
  it("targets the canonical ping path when adopting an application for a single address", () => {
    const applicationId = "00000000-0000-4000-8000-000000000001";
    expect(pingAccessProps({ ...env, PIGEON_PING_ACCESS_APP_ID: applicationId })).toMatchObject({
      applicationId,
      name: "Pigeon pings",
      type: "self_hosted",
      appLauncherVisible: false,
      domain: "pigeon.example.com/ping/*",
      policies: [{ decision: "non_identity", include: [{ ip: "203.0.113.42/32" }] }],
    });
  });

  it("allows each distinct host once across mixed IPv4 and equivalent IPv6 spellings", () => {
    const app = pingAccessProps({
      ...env,
      PIGEON_PING_ALLOWED_IP: "2001:0DB8:0:0:0:0:0:0042, 203.0.113.42, 2001:db8::42, 203.0.113.42",
    });
    expect(app?.policies).toMatchObject([
      { include: [{ ip: "2001:db8::42/128" }, { ip: "203.0.113.42/32" }] },
    ]);
  });

  it.each(["", "garbage", "203.0.113.0/24", "fe80::1%en0", "[2001:db8::42]"])(
    "rejects the entire list when it contains an invalid entry (%j)",
    (entry) => {
      expect(() =>
        pingAccessProps({ ...env, PIGEON_PING_ALLOWED_IP: `203.0.113.42,${entry}` }),
      ).toThrow("PIGEON_PING_ALLOWED_IP");
    },
  );

  it("skips unmanaged deployments and local development", () => {
    expect(pingAccessProps({})).toBeUndefined();
    expect(pingAccessProps({ ...env, ALCHEMY_DEV: "1" })).toBeUndefined();
  });

  it("rejects incomplete Access configuration", () => {
    expect(() => pingAccessProps({ PIGEON_PING_ACCESS_APP_ID: "existing" })).toThrow(
      "PIGEON_PING_ALLOWED_IP",
    );
    expect(() => pingAccessProps({ ...env, PIGEON_PING_ACCESS_APP_ID: " " })).toThrow(
      "PIGEON_PING_ACCESS_APP_ID",
    );
    expect(() => pingAccessProps({ ...env, PIGEON_DOMAIN: "" })).toThrow("PIGEON_DOMAIN");
    expect(() => pingAccessProps({ ...env, PIGEON_DOMAIN: "example.com/other" })).toThrow(
      "PIGEON_DOMAIN",
    );
  });
});
