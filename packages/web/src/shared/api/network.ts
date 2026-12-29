/** The page's own request, for the website and its Workers (`self` is both). Looked up at each call, so a test's stand-in answers. */
const pageRequest: typeof fetch = (...request) => self.fetch(...request);

let current: typeof fetch = pageRequest;

/** Requests go the host's way (Obsidian's `requestUrl`), or the page's when the host has none. Only `setHost` calls this. */
export const sendRequestsThrough = (host: { request?: typeof fetch }): void => {
  current = host.request ?? pageRequest;
};

/** Every request the app makes leaves through here. */
export const sendRequest: typeof fetch = (...request) => current(...request);
