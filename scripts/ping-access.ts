import { isIP } from "node:net";

import type * as Cloudflare from "@alchemy.run/cloudflare";

export function pingAccessProps(
  env: NodeJS.ProcessEnv,
): Cloudflare.Access.ApplicationProps | undefined {
  if (env.ALCHEMY_DEV) {
    return;
  }

  const ip = env.PIGEON_PING_ALLOWED_IP?.trim();
  const applicationId = env.PIGEON_PING_ACCESS_APP_ID?.trim();
  if (ip === undefined && applicationId === undefined) {
    return;
  }

  const family = isIP(ip ?? "");
  if (!ip || !family || ip.includes("%")) {
    throw new Error("Set PIGEON_PING_ALLOWED_IP to a single IPv4 or IPv6 address.");
  }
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
        include: [{ ip: `${ip}/${family === 4 ? 32 : 128}` }],
      },
    ],
  };
}
