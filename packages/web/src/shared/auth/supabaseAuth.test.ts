// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

const created = vi.hoisted(() => ({ calls: [] as unknown[][] }));
vi.mock("@supabase/supabase-js", () => ({
  createClient: (...args: unknown[]) => {
    created.calls.push(args);
    return { client: created.calls.length };
  },
}));

/** The project is read at import time, so each case stubs the env and imports afresh. */
const importFresh = async () => {
  vi.resetModules();
  return import("./supabaseAuth");
};

const configure = () => {
  vi.stubEnv("VITE_SUPABASE_URL", "https://example.supabase.co");
  vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_test");
};

const authOptions = () =>
  created.calls
    .map((call) => (call[2] as { auth?: Record<string, unknown> } | undefined)?.auth)
    .filter((auth): auth is Record<string, unknown> => auth !== undefined);

afterEach(() => {
  vi.unstubAllEnvs();
  created.calls = [];
  localStorage.clear();
  window.history.replaceState(null, "", "/");
});

// #218: Google and GitHub through Supabase Auth, with one client that signs in.
describe("supabaseAuth", () => {
  it("has no client when the build names no Supabase project", async () => {
    vi.stubEnv("VITE_SUPABASE_URL", "");
    vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY", "");
    vi.stubEnv("VITE_SUPABASE_ANON_KEY", "");
    const { getSupabaseAuth } = await importFresh();
    expect(getSupabaseAuth()).toBeNull();
  });

  it("makes one client, on first use, that keeps the session and reads the provider's return on /login", async () => {
    configure();
    // A sign-in this browser started: Supabase keeps its PKCE verifier until the code is traded.
    localStorage.setItem("semantra.auth-code-verifier", "verifier");
    window.history.replaceState(null, "", "/login?code=one-time");
    const { getSupabaseAuth } = await importFresh();
    // Importing the module makes nothing, and makes no community client either.
    expect(created.calls).toHaveLength(0);

    const first = getSupabaseAuth();
    expect(getSupabaseAuth()).toBe(first);
    expect(created.calls).toHaveLength(1);
    expect(created.calls[0]?.slice(0, 2)).toEqual(["https://example.supabase.co", "sb_publishable_test"]);
    expect(authOptions()).toEqual([
      {
        flowType: "pkce",
        storageKey: "semantra.auth",
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
      },
    ]);
  });

  // #218 review, finding 4: auth-js reads `?error_description=` or `#access_token=` on any page as
  // a failed sign-in and deletes the stored session, so a crafted link could sign anyone out.
  it.each(["/scene?error_description=x", "/shared/abc#access_token=x", "/settings?code=x", "/login-help"])(
    "reads no sign-in return from the address when it starts anywhere but /login (%s)",
    async (address) => {
      configure();
      localStorage.setItem("semantra.auth-code-verifier", "verifier");
      window.history.replaceState(null, "", address);
      const { getSupabaseAuth } = await importFresh();
      getSupabaseAuth();
      expect(authOptions()[0]?.detectSessionInUrl).toBe(false);
    },
  );

  // The same link on /login: with no sign-in started in this browser there is no return to read.
  it("reads no sign-in return on /login either when this browser started no sign-in", async () => {
    configure();
    window.history.replaceState(null, "", "/login?error_description=x");
    const { getSupabaseAuth } = await importFresh();
    getSupabaseAuth();
    expect(authOptions()[0]?.detectSessionInUrl).toBe(false);
  });
});
