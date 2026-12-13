import type * as Cloudflare from "@alchemy.run/cloudflare";

import { pigeonHostname } from "../apps/api/src/domain.ts";

function isValidEmail(value: string): boolean {
  const at = value.indexOf("@");
  if (at <= 0 || at !== value.lastIndexOf("@") || /\s/.test(value)) {
    return false;
  }
  const domain = value.slice(at + 1);
  if (domain.length > 253 || !domain.includes(".")) {
    return false;
  }
  return domain.split(".").every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label));
}

export function dashboardAccessProps(
  env: NodeJS.ProcessEnv,
): Cloudflare.Access.ApplicationProps | undefined {
  if (env.ALCHEMY_DEV) {
    return;
  }

  const rawMode = env.PIGEON_AUTH_MODE?.trim().toLowerCase();
  const mode = rawMode && rawMode.length > 0 ? rawMode : "access";
  if (mode !== "access") {
    return;
  }

  const domain = pigeonHostname(env.PIGEON_DOMAIN);
  if (!domain) {
    throw new Error("PIGEON_AUTH_MODE=access requires PIGEON_DOMAIN.");
  }

  const emails = new Set<string>();
  for (const entry of (env.PIGEON_ACCESS_ALLOWED_EMAILS ?? "").split(",")) {
    const email = entry.trim().toLowerCase();
    if (!isValidEmail(email)) {
      throw new Error(
        "Set PIGEON_ACCESS_ALLOWED_EMAILS to one or more comma-separated email addresses.",
      );
    }
    emails.add(email);
  }

  const applicationId = env.PIGEON_ACCESS_APP_ID?.trim();
  if (applicationId === "") {
    throw new Error(
      "Set PIGEON_ACCESS_APP_ID to the existing dashboard application ID or omit it.",
    );
  }

  return {
    type: "self_hosted",
    name: "Pigeon",
    domain,
    applicationId,
    policies: [
      {
        name: "Allow operators",
        decision: "allow",
        include: Array.from(emails, (email) => ({ email })),
      },
    ],
  };
}
