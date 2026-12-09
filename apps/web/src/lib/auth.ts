/**
 * Where to go after signing in: the `next` param when it is a path on this site, otherwise the
 * board. Protocol-relative (`//host`) and backslash (`/\host`) values are refused, since
 * browsers treat both as another origin.
 */
export const getSafeNextPath = (next: string | undefined): string => {
  const raw = next?.trim();
  if (!raw || !raw.startsWith("/") || raw.startsWith("//") || raw.charCodeAt(1) === 92) {
    return "/";
  }
  return raw;
};
