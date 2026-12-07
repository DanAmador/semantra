// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

import { prefersReducedMotion } from "./motion";

describe("prefersReducedMotion", () => {
  const originalMatchMedia = window.matchMedia;

  afterEach(() => {
    window.matchMedia = originalMatchMedia;
  });

  it("returns false when the OS/browser has no motion preference", () => {
    window.matchMedia = vi.fn().mockReturnValue({ matches: false }) as unknown as typeof window.matchMedia;

    expect(prefersReducedMotion()).toBe(false);
    expect(window.matchMedia).toHaveBeenCalledWith("(prefers-reduced-motion: reduce)");
  });

  it("returns true when the user asked for reduced motion", () => {
    window.matchMedia = vi.fn().mockReturnValue({ matches: true }) as unknown as typeof window.matchMedia;

    expect(prefersReducedMotion()).toBe(true);
  });

  it("treats a missing matchMedia (SSR/older test env) as no preference", () => {
    // @ts-expect-error -- simulating an environment without matchMedia
    window.matchMedia = undefined;

    expect(prefersReducedMotion()).toBe(false);
  });
});
