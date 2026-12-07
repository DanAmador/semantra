// @vitest-environment jsdom
// #218 review: the REAL supabase-js client behind AuthProvider, with only `fetch` faked, for what a
// mock cannot show: how auth-js reads the address as it starts, and how long a refresh holds who is
// signed in.
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/shared/config/staticMode", () => ({ isStaticMode: false }));

const STORAGE_KEY = "semantra.auth";
const now = () => Math.round(Date.now() / 1000);
const sessionJson = (expiresIn: number, token = "access-old") => ({
  access_token: token,
  token_type: "bearer",
  expires_in: 3600,
  expires_at: now() + expiresIn,
  refresh_token: "refresh-old",
  user: {
    id: "u1",
    aud: "authenticated",
    role: "authenticated",
    email: "jana@example.com",
    app_metadata: { provider: "github" },
    user_metadata: { full_name: "Jana Weber" },
    created_at: new Date().toISOString(),
  },
});

let requests: string[] = [];
let respond: (url: string) => Promise<Response> = async () => new Response("{}", { status: 404 });

/** The project and the mode are read at import time: stub the env, then import afresh. */
const importFresh = async () => {
  vi.resetModules();
  return import("./AuthProvider");
};

const Probe = ({ useAuth }: { useAuth: typeof import("./AuthProvider").useAuth }) => {
  const { loading, headersPending, session } = useAuth();
  return (
    <>
      <p data-testid="app">{headersPending ? "held" : "free"}</p>
      <p data-testid="who">{loading ? "unknown" : session ? `in:${session.user.name}` : "out"}</p>
    </>
  );
};

const renderAt = async (path: string) => {
  window.history.replaceState(null, "", path);
  const { AuthProvider, useAuth } = await importFresh();
  render(
    <AuthProvider>
      <Probe useAuth={useAuth} />
    </AuthProvider>,
  );
};

beforeEach(() => {
  vi.stubEnv("VITE_AUTH_MODE", "supabase");
  vi.stubEnv("VITE_SUPABASE_URL", "https://example.supabase.co");
  vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_test");
  requests = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      requests.push(url.replace("https://example.supabase.co", ""));
      return respond(url);
    }),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  localStorage.clear();
  sessionStorage.clear();
  window.history.replaceState(null, "", "/");
  respond = async () => new Response("{}", { status: 404 });
});

describe("AuthProvider with the real Supabase client (#218 review)", () => {
  // Finding 4: auth-js took this for a failed sign-in and deleted the stored session.
  it.each([
    "/scene?error_description=x",
    "/shared/abc?error=access_denied&error_description=x",
    "/login?error=access_denied&error_description=x",
  ])(
    "keeps a stored session when a link carries a sign-in error this browser did not start (%s)",
    async (path) => {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(sessionJson(3600)));
      await renderAt(path);
      await waitFor(() => expect(screen.getByTestId("who").textContent).toBe("in:Jana Weber"));
      expect(localStorage.getItem(STORAGE_KEY)).not.toBeNull();
    },
  );

  // Finding 2: a stored session whose token has expired is refreshed first. The app goes on at
  // once; who is signed in waits for the refresh, and never shows as signed out meanwhile.
  it("frees the app at once while an expired session refreshes, and shows it signed in after", async () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(sessionJson(-60)));
    let answer: () => void = () => {};
    respond = (url) =>
      url.includes("/token")
        ? new Promise((resolve) => {
            answer = () => resolve(new Response(JSON.stringify(sessionJson(3600, "access-new")), { status: 200 }));
          })
        : Promise.resolve(new Response("{}", { status: 404 }));
    await renderAt("/scene");
    expect(screen.getByTestId("app").textContent).toBe("free");
    expect(screen.getByTestId("who").textContent).toBe("unknown");
    await waitFor(() => expect(requests.some((url) => url.includes("/token"))).toBe(true));
    expect(screen.getByTestId("who").textContent).toBe("unknown");

    answer();
    await waitFor(() => expect(screen.getByTestId("who").textContent).toBe("in:Jana Weber"));
  });

  it("asks Supabase nothing for a visitor with no stored session", async () => {
    await renderAt("/scene");
    expect(screen.getByTestId("app").textContent).toBe("free");
    expect(screen.getByTestId("who").textContent).toBe("out");
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(requests).toEqual([]);
  });
});
