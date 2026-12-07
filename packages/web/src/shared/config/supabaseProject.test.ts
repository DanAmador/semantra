import { afterEach, describe, expect, it, vi } from "vitest";

/** The module reads the env at import time, so each case stubs it and imports afresh. */
const importFresh = async () => {
  vi.resetModules();
  return import("./supabaseProject");
};

afterEach(() => {
  vi.unstubAllEnvs();
});

// #218 review: the project both Supabase clients use, read without loading supabase-js.
describe("supabaseProject", () => {
  it("names the project from the URL and the publishable key", async () => {
    vi.stubEnv("VITE_SUPABASE_URL", " https://example.supabase.co ");
    vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_test");
    vi.stubEnv("VITE_SUPABASE_ANON_KEY", "");
    const { supabaseProject } = await importFresh();
    expect(supabaseProject).toEqual({ url: "https://example.supabase.co", publicKey: "sb_publishable_test" });
  });

  it("falls back to the legacy anon key name", async () => {
    vi.stubEnv("VITE_SUPABASE_URL", "https://example.supabase.co");
    vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY", "");
    vi.stubEnv("VITE_SUPABASE_ANON_KEY", "legacy_anon_key");
    const { supabaseProject } = await importFresh();
    expect(supabaseProject?.publicKey).toBe("legacy_anon_key");
  });

  it("names none when the URL or the key is missing", async () => {
    vi.stubEnv("VITE_SUPABASE_URL", "");
    vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_test");
    expect((await importFresh()).supabaseProject).toBeNull();
    vi.stubEnv("VITE_SUPABASE_URL", "https://example.supabase.co");
    vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY", "");
    vi.stubEnv("VITE_SUPABASE_ANON_KEY", "");
    expect((await importFresh()).supabaseProject).toBeNull();
  });
});
