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

  const cidrs = new Set<string>();
  for (const entry of (allowedIps ?? "").split(",")) {
    const ip = entry.trim();
    const family = isIP(ip);
    if (!family || ip.includes("%")) {
      throw new Error(
        "Set PIGEON_PING_ALLOWED_IP to one or more comma-separated IPv4 or IPv6 addresses.",
      );
    }
    // URL serialization compresses IPv6 and folds case. Strip the host brackets.
    if (family === 6) {
      const hostname = new URL(`http://[${ip}]`).hostname;
      cidrs.add(`${hostname.slice(1, -1)}/128`);
    } else {
      cidrs.add(`${ip}/32`);
    }
  }

  const domain = env.PIGEON_DOMAIN?.trim();
  if (!domain) {
    throw new Error("PIGEON_PING_ALLOWED_IP requires PIGEON_DOMAIN.");
  }
  const url = URL.parse(`https://${domain}`);
  if (
    !url ||
    url.pathname !== "/" ||
    url.username ||
    url.password ||
    url.port ||
    url.search ||
    url.hash
  ) {
    throw new Error("Set PIGEON_DOMAIN to the Worker's custom hostname.");
  }
  if (applicationId === "") {
    throw new Error(
      "Set PIGEON_PING_ACCESS_APP_ID to the existing ping application ID or omit it.",
    );
  }

  return {
    type: "self_hosted",
    name: "Pigeon pings",
    appLauncherVisible: false,
    domain: `${url.hostname}/ping/*`,
    applicationId,
    policies: [
      {
        name: "Allow pings from home",
        decision: "non_identity",
        include: Array.from(cidrs, (ip) => ({ ip })),
      },
    ],
  };
}
