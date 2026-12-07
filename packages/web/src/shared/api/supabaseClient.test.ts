import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * The module reads `import.meta.env` at import time, so each case stubs the env
 * and re-imports via `vi.resetModules()` to stay hermetic regardless of the
 * developer's real `.env`.
 */
describe("supabaseClient", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  const importFresh = async () => {
    vi.resetModules();
    return import("./supabaseClient");
  };

  it("is null and reports unconfigured when no public key is set", async () => {
    vi.stubEnv("VITE_SUPABASE_URL", "");
    vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY", "");
    vi.stubEnv("VITE_SUPABASE_ANON_KEY", "");
    const { supabase, isSupabaseConfigured } = await importFresh();
    expect(supabase).toBeNull();
    expect(isSupabaseConfigured()).toBe(false);
  });

  it("is null when the URL is set but the key is missing", async () => {
    vi.stubEnv("VITE_SUPABASE_URL", "https://example.supabase.co");
    vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY", "");
    vi.stubEnv("VITE_SUPABASE_ANON_KEY", "");
    const { supabase, isSupabaseConfigured } = await importFresh();
    expect(supabase).toBeNull();
    expect(isSupabaseConfigured()).toBe(false);
  });

  it("constructs a client from the publishable key when configured", async () => {
    vi.stubEnv("VITE_SUPABASE_URL", "https://example.supabase.co");
    vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_test");
    vi.stubEnv("VITE_SUPABASE_ANON_KEY", "");
    const { supabase, isSupabaseConfigured } = await importFresh();
    expect(supabase).not.toBeNull();
    expect(isSupabaseConfigured()).toBe(true);
  });

  it("falls back to the legacy anon key name", async () => {
    vi.stubEnv("VITE_SUPABASE_URL", "https://example.supabase.co");
    vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY", "");
    vi.stubEnv("VITE_SUPABASE_ANON_KEY", "legacy_anon_key");
    const { supabase, isSupabaseConfigured } = await importFresh();
    expect(supabase).not.toBeNull();
    expect(isSupabaseConfigured()).toBe(true);
  });

  // #218: signing in has its own client (`shared/auth/supabaseAuth.ts`). This one stays anonymous,
  // so a share or a cached vector never carries an Account's token, and it makes no auth client of
  // its own: two in one page make Supabase warn about clients sharing a session.
  it("stays anonymous, with no auth client of its own", async () => {
    vi.stubEnv("VITE_SUPABASE_URL", "https://example.supabase.co");
    vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_test");
    vi.stubEnv("VITE_SUPABASE_ANON_KEY", "");
    const { supabase } = await importFresh();
    expect(() => supabase?.auth.getSession).toThrow(/accessToken option/);
  });

  it("degrades to null (never throws) when the URL is malformed", async () => {
    vi.stubEnv("VITE_SUPABASE_URL", "not a url");
    vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_test");
    vi.stubEnv("VITE_SUPABASE_ANON_KEY", "");
    const { supabase, isSupabaseConfigured } = await importFresh();
    // createClient throws on a malformed URL; the boot-safe wrap catches it.
    expect(supabase).toBeNull();
    expect(isSupabaseConfigured()).toBe(false);
  });
});
