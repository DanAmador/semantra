import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * Both flags read `import.meta.env` at import time, so each case stubs the env
 * and re-imports via `vi.resetModules()` to stay hermetic (see
 * shared/api/supabaseClient.test.ts for the same pattern).
 */
describe("staticMode", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  const importFresh = async () => {
    vi.resetModules();
    return import("./staticMode");
  };

  it("isStaticMode is false and mockApiEnabled is false when VITE_STATIC is unset", async () => {
    vi.stubEnv("VITE_STATIC", "false");
    vi.stubEnv("VITE_MOCK", "");
    const { isStaticMode, mockApiEnabled } = await importFresh();
    expect(isStaticMode).toBe(false);
    expect(mockApiEnabled).toBe(false);
  });

  it("mockApiEnabled stays false for a dev run with VITE_STATIC=true and no VITE_MOCK (dev:all against a real backend)", async () => {
    vi.stubEnv("VITE_STATIC", "true");
    vi.stubEnv("VITE_MOCK", "");
    const { isStaticMode, mockApiEnabled } = await importFresh();
    expect(isStaticMode).toBe(true);
    expect(mockApiEnabled).toBe(false);
  });

  it("mockApiEnabled turns on for an explicit mock dev run (VITE_STATIC=true, VITE_MOCK=true, e.g. dev:static)", async () => {
    vi.stubEnv("VITE_STATIC", "true");
    vi.stubEnv("VITE_MOCK", "true");
    const { isStaticMode, mockApiEnabled } = await importFresh();
    expect(isStaticMode).toBe(true);
    expect(mockApiEnabled).toBe(true);
  });
});
