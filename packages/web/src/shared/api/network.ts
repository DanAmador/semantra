/**
 * Every request the app makes leaves through here. It is the browser's `fetch`, not Obsidian's `requestUrl`:
 * the app also runs as a website and in Workers, and needs requests it can stop and answers it can stream.
 * Looked up at each call, so a test's stand-in is the one that answers.
 */
export const sendRequest: typeof fetch = (...request) => fetch(...request);
