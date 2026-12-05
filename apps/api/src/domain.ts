/** Parse the custom DNS hostname used by the Worker, Access and alert links. */
export function pigeonHostname(value: string | undefined): string | undefined {
  const input = value?.trim();
  if (!input) {
    return undefined;
  }
  const name = input.replace(/\/$/, "");
  const invalidHostname = "Set PIGEON_DOMAIN to the Worker's custom DNS hostname.";
  let hostname: string;
  try {
    hostname = new URL(`https://${name}`).hostname;
  } catch {
    throw new Error(invalidHostname);
  }
  // Check the original text because URL parsing discards default ports and empty query strings.
  if (
    /[\s/:?#@%\\]/u.test(name) ||
    hostname.length > 253 ||
    /^[\d.]+$/.test(hostname) ||
    !hostname.split(".").every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))
  ) {
    throw new Error(invalidHostname);
  }
  return hostname;
}

export function pigeonPublicUrl(explicitUrl: string, domain: string): string | null {
  const hostname = pigeonHostname(domain);
  return explicitUrl.trim() || (hostname ? `https://${hostname}` : null);
}
