import { isIP } from "node:net";

import type * as Cloudflare from "@alchemy.run/cloudflare";

export function pingAccessProps(
  env: NodeJS.ProcessEnv,
): Cloudflare.Access.ApplicationProps | undefined {
  if (env.ALCHEMY_DEV) {
    return;
  }

  const allowedIps = env.PIGEON_PING_ALLOWED_IP;
  const applicationId = env.PIGEON_PING_ACCESS_APP_ID?.trim();
  if (allowedIps === undefined && applicationId === undefined) {
    return;
  }

  const addresses = new Set((allowedIps ?? "").split(",").map((entry) => entry.trim()));
  const include = Array.from(addresses, (ip) => {
    const family = isIP(ip);
    if (!family || ip.includes("%")) {
      throw new Error(
        "Set PIGEON_PING_ALLOWED_IP to one or more comma-separated IPv4 or IPv6 addresses.",
      );
    }
    return { ip: `${ip}/${family === 4 ? 32 : 128}` };
  });
  if (!env.PIGEON_DOMAIN?.trim()) {
    throw new Error("PIGEON_PING_ALLOWED_IP requires PIGEON_DOMAIN.");
  }
  if (applicationId === "") {
    throw new Error(
      "Set PIGEON_PING_ACCESS_APP_ID to the existing ping application ID or omit it.",
    );
  }

  return {
    type: "self_hosted",
    domain: `${env.PIGEON_DOMAIN.trim()}/ping/*`,
    applicationId,
    policies: [
      {
        name: "Allow pings from home",
        decision: "non_identity",
        include,
      },
    ],
  };
}
