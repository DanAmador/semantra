/**
 * Tests without a page run in plain Node, which has no `self`. Browsers and Workers always do, and the app's
 * timers (`shared/lib/timers.ts`) are looked up on it.
 */
if (typeof self === "undefined") Object.defineProperty(globalThis, "self", { value: globalThis, configurable: true, writable: true });

export {};
