import { vi } from "vitest";

/**
 * Test-only DOM polyfills required to render the CommandPalette under jsdom: a no-op
 * `ResizeObserver` (cmdk observes its list) and a stubbed `scrollIntoView` (jsdom has neither).
 */
export const installCommandPaletteDom = (): void => {
  class MockResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any, no-restricted-syntax
  (globalThis as any).ResizeObserver = MockResizeObserver;
  HTMLElement.prototype.scrollIntoView = vi.fn();
};
