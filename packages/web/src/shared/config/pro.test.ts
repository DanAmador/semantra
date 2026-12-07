import { afterEach, describe, expect, it, vi } from "vitest";

import { abilities, isProEnabled } from "./pro";

afterEach(() => vi.unstubAllEnvs());

describe("VITE_PRO", () => {
  it("is on when unset or on", () => {
    expect(isProEnabled()).toBe(true);
    vi.stubEnv("VITE_PRO", "on");
    expect(abilities()).toEqual({ pro: true });
  });
  it("is off only when set to off", () => {
    vi.stubEnv("VITE_PRO", "off");
    expect(isProEnabled()).toBe(false);
    expect(abilities()).toEqual({ pro: false });
  });
});
