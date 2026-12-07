/** Last path segment of a URI (shared by core/web/server); falls back to `fallback`, then `"term"`.
 * Pass `uri` as `fallback` to fall back to the original uri string instead. */
export const localNameFromUri = (uri?: string, fallback?: string) => {
  if (uri) {
    const parts = uri.split(/[#/]/).filter(Boolean);
    if (parts.length) {
      return parts[parts.length - 1];
    }
  }
  if (fallback?.includes(":")) {
    return fallback.split(":").pop() ?? fallback;
  }
  return fallback ?? "term";
};
