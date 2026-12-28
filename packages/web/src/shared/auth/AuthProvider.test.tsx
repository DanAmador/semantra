// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { getAuthHeaders, requestUserId } from "./authHeaders";
import { AuthProvider, useAuth } from "./AuthProvider";
import { SUPABASE_AUTH_STORAGE_KEY } from "./authStorage";
import { SIGN_IN_RETURN_KEY } from "./signInReturn";
import { STUB_SESSION_KEY } from "./stubSession";

import { absoluteAppUrl } from "@/shared/config/routes";

const flags = vi.hoisted(() => ({ static: false, project: true }));
vi.mock("@/shared/config/staticMode", () => ({
  get isStaticMode() {
    return flags.static;
  },
}));
vi.mock("@/shared/config/supabaseProject", () => ({
  get supabaseProject() {
    return flags.project ? { url: "https://example.supabase.co", publicKey: "sb_publishable_test" } : null;
  },
}));

type Listener = (event: string, session: unknown) => void;
const fake = vi.hoisted(() => {
  const state = {
    asked: 0,
    unreachable: false,
    listener: null as Listener | null,
    unsubscribe: vi.fn(),
    signInWithOAuth: vi.fn(async (_options: unknown) => ({ data: {}, error: null as unknown })),
    signOut: vi.fn(async (_options: unknown) => ({ error: null as unknown })),
    initialize: vi.fn(async () => ({ error: null as unknown })),
    getSession: vi.fn(async () => ({ data: { session: null as unknown }, error: null })),
  };
  const client = {
    auth: {
      onAuthStateChange: (listener: Listener) => {
        state.listener = listener;
        return { data: { subscription: { unsubscribe: state.unsubscribe } } };
      },
      signInWithOAuth: (options: unknown) => state.signInWithOAuth(options),
      signOut: (options: unknown) => state.signOut(options),
      initialize: () => state.initialize(),
      getSession: () => state.getSession(),
    },
  };
  return { state, client };
});
// The provider loads the client's module with import(), through this loader. Mocking the loader
// keeps vitest from racing two first import()s of a mocked module, where one got the real client.
vi.mock("./loadSupabaseAuth", () => ({
  loadSupabaseAuth: async () => ({
    getSupabaseAuth: () => {
      fake.state.asked += 1;
      if (fake.state.unreachable) throw new Error("the chunk did not load");
      return fake.client;
    },
  }),
}));

const supabaseSession = {
  access_token: "token",
  user: { id: "u1", email: "jana@example.com", user_metadata: { full_name: "Jana Weber" } },
};

const wrapper = ({ children }: { children: ReactNode }) => <AuthProvider>{children}</AuthProvider>;
const renderAuth = () => renderHook(() => useAuth(), { wrapper });

/** The app starts on this address. */
const startOn = (path: string) => window.history.replaceState(null, "", path);
/** This browser keeps an Account's session, as Supabase's client writes it. */
const storeSession = () => localStorage.setItem(SUPABASE_AUTH_STORAGE_KEY, JSON.stringify(supabaseSession));

/** The client is up and listening (it loads with import()). */
const clientListening = () => waitFor(() => expect(fake.state.listener).not.toBeNull());

/** Supabase says who is signed in, as it does once it has started. */
const announce = (event: string, session: unknown) =>
  act(() => {
    fake.state.listener?.(event, session);
  });

/** Another tab changed the stored session: the browser tells this one with a storage event. */
const otherTabWrites = (newValue: string | null) =>
  act(() => {
    window.dispatchEvent(new StorageEvent("storage", { key: SUPABASE_AUTH_STORAGE_KEY, newValue }));
  });

beforeEach(() => {
  vi.stubEnv("VITE_AUTH_MODE", "supabase");
  flags.static = false;
  flags.project = true;
  fake.state.asked = 0;
  fake.state.unreachable = false;
  fake.state.listener = null;
  startOn("/scene");
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.clearAllMocks();
  fake.state.signInWithOAuth.mockImplementation(async () => ({ data: {}, error: null }));
  fake.state.signOut.mockImplementation(async () => ({ error: null }));
  fake.state.initialize.mockImplementation(async () => ({ error: null }));
  fake.state.getSession.mockImplementation(async () => ({ data: { session: null }, error: null }));
  localStorage.clear();
  sessionStorage.clear();
  startOn("/");
});

// #218: sign in with Google or GitHub through Supabase Auth; signing out leaves a Scene that works.
describe("AuthProvider in supabase mode", () => {
  // #218 review, findings 1 and 2: nobody is signed in here, so there is nothing to ask Supabase.
  it("knows at once that a visitor with no stored session is signed out, and loads no Supabase code", () => {
    const { result } = renderAuth();
    expect(result.current.mode).toBe("supabase");
    expect(result.current.headersPending).toBe(false);
    expect(result.current.loading).toBe(false);
    expect(result.current.session).toBeNull();
    expect(fake.state.asked).toBe(0);
  });

  // Finding 2: the app never waits on Supabase (an Account's session adds nothing to its requests);
  // only who is signed in waits, so a session still refreshing never shows as signed out.
  it("holds nothing back for a stored session, and leaves it unknown until Supabase answers, however long", async () => {
    storeSession();
    const { result } = renderAuth();
    expect(result.current.headersPending).toBe(false);
    expect(result.current.loading).toBe(true);
    await clientListening();

    vi.useFakeTimers();
    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(result.current.loading).toBe(true);
    expect(result.current.session).toBeNull();
    vi.useRealTimers();

    await announce("INITIAL_SESSION", supabaseSession);
    expect(result.current.loading).toBe(false);
    expect(result.current.session?.user).toEqual({ id: "u1", email: "jana@example.com", name: "Jana Weber" });
  });

  it("starts the client on /login, the provider's return, with no stored session", async () => {
    localStorage.setItem(`${SUPABASE_AUTH_STORAGE_KEY}-code-verifier`, "verifier");
    startOn("/login?code=one-time");
    const { result } = renderAuth();
    expect(result.current.loading).toBe(true);
    await clientListening();
    await announce("INITIAL_SESSION", supabaseSession);
    expect(result.current.session?.user.id).toBe("u1");
  });

  it("loads nothing on /login when no sign-in was started here and nobody is signed in", () => {
    startOn("/login?error_description=x");
    const { result } = renderAuth();
    expect(result.current.loading).toBe(false);
    expect(fake.state.asked).toBe(0);
  });

  it("knows nobody is signed in once Supabase says so", async () => {
    storeSession();
    const { result } = renderAuth();
    await clientListening();
    await announce("INITIAL_SESSION", null);
    expect(result.current.loading).toBe(false);
    expect(result.current.session).toBeNull();
  });

  it("starts Google or GitHub on Supabase, coming back to /login, and remembers where the visitor was", async () => {
    const { result } = renderAuth();

    let problem: unknown = "unset";
    await act(async () => {
      problem = await result.current.signInWithProvider("github", "/shared/abc");
    });
    expect(problem).toBeNull();
    expect(fake.state.signInWithOAuth).toHaveBeenCalledWith({
      provider: "github",
      options: { redirectTo: absoluteAppUrl("/login") },
    });
    expect(sessionStorage.getItem(SIGN_IN_RETURN_KEY)).toBe("/shared/abc");

    fake.state.signInWithOAuth.mockImplementation(async () => ({ data: {}, error: new Error("nope") }));
    await act(async () => {
      problem = await result.current.signInWithProvider("google", "/scene");
    });
    expect(problem).toBe("did-not-start");

    fake.state.unreachable = true;
    await act(async () => {
      problem = await result.current.signInWithProvider("google", "/scene");
    });
    expect(problem).toBe("did-not-start");
  });

  it("says sign in is not set up when the build names no Supabase project, and asks nothing", async () => {
    flags.project = false;
    storeSession();
    const { result } = renderAuth();
    expect(result.current.loading).toBe(false);
    let problem: unknown = null;
    await act(async () => {
      problem = await result.current.signInWithProvider("google", "/scene");
    });
    expect(problem).toBe("not-set-up");
    expect(fake.state.asked).toBe(0);
  });

  it("finishes a provider's return: signed in when the code traded for a session, a problem otherwise", async () => {
    startOn("/login?code=one-time");
    const { result } = renderAuth();
    let problem: unknown = "unset";

    fake.state.getSession.mockImplementation(async () => ({ data: { session: supabaseSession }, error: null }));
    await act(async () => {
      problem = await result.current.finishSignIn();
    });
    expect(problem).toBeNull();

    fake.state.initialize.mockImplementation(async () => ({ error: new Error("bad code") }));
    await act(async () => {
      problem = await result.current.finishSignIn();
    });
    expect(problem).toBe("did-not-finish");

    fake.state.initialize.mockImplementation(async () => ({ error: null }));
    fake.state.getSession.mockImplementation(async () => ({ data: { session: null }, error: null }));
    await act(async () => {
      problem = await result.current.finishSignIn();
    });
    expect(problem).toBe("did-not-finish");
  });

  it("signs out of this browser only", async () => {
    storeSession();
    const { result } = renderAuth();
    await clientListening();
    await announce("INITIAL_SESSION", supabaseSession);
    await act(async () => {
      await result.current.signOut();
    });
    expect(fake.state.signOut).toHaveBeenCalledWith({ scope: "local" });
    expect(result.current.session).toBeNull();
  });

  it("is signed out after Sign out even when Supabase cannot be reached", async () => {
    storeSession();
    fake.state.signOut.mockImplementation(async () => ({ error: new Error("offline") }));
    const { result } = renderAuth();
    await clientListening();
    await announce("INITIAL_SESSION", supabaseSession);
    await act(async () => {
      await result.current.signOut();
    });
    expect(result.current.session).toBeNull();
    expect(localStorage.getItem(SUPABASE_AUTH_STORAGE_KEY)).toBeNull();
  });

  it("is signed out after Sign out even when the client's code cannot load", async () => {
    storeSession();
    const { result } = renderAuth();
    await clientListening();
    await announce("INITIAL_SESSION", supabaseSession);
    fake.state.unreachable = true;
    await act(async () => {
      await result.current.signOut();
    });
    expect(result.current.session).toBeNull();
    expect(localStorage.getItem(SUPABASE_AUTH_STORAGE_KEY)).toBeNull();
  });

  // Review nit: the offline fallback removes the stored session by hand, which Supabase does not
  // broadcast; the browser's storage event reaches the other tabs either way.
  it("follows another tab: signed out there is signed out here, signed in there starts the client here", async () => {
    storeSession();
    const { result } = renderAuth();
    await clientListening();
    await announce("INITIAL_SESSION", supabaseSession);
    await otherTabWrites(null);
    expect(result.current.session).toBeNull();
    cleanup();

    localStorage.clear();
    fake.state.listener = null;
    fake.state.asked = 0;
    const second = renderAuth();
    expect(fake.state.asked).toBe(0);
    await otherTabWrites(JSON.stringify(supabaseSession));
    await clientListening();
    await announce("INITIAL_SESSION", supabaseSession);
    expect(second.result.current.session?.user.id).toBe("u1");
  });

  it("ignores a stub session left in this browser", async () => {
    localStorage.setItem(
      STUB_SESSION_KEY,
      JSON.stringify({ user: { id: "dev", email: "dev@local.semantra" }, accessToken: null, isStub: true }),
    );
    const { result } = renderAuth();
    expect(result.current.session).toBeNull();
  });

  it("stops listening when it goes", async () => {
    storeSession();
    const { unmount } = renderAuth();
    await clientListening();
    unmount();
    expect(fake.state.unsubscribe).toHaveBeenCalled();
  });
});

describe("AuthProvider in stub mode", () => {
  it("signs in as the stub user from either button, and never makes a Supabase client", async () => {
    vi.stubEnv("VITE_AUTH_MODE", "stub");
    storeSession();
    const { result } = renderAuth();
    expect(result.current.mode).toBe("stub");
    expect(result.current.loading).toBe(false);
    expect(result.current.headersPending).toBe(false);
    expect(result.current.session).toBeNull();

    await act(async () => {
      await result.current.signInWithProvider("google", "/scene");
    });
    expect(result.current.session?.isStub).toBe(true);
    expect(result.current.session?.user.id).toBeTruthy();

    await act(async () => {
      await result.current.signOut();
    });
    expect(result.current.session).toBeNull();
    expect(fake.state.asked).toBe(0);
  });

  it("holds the app for its first render, so nothing asks the server before the guest session is in", () => {
    flags.static = true;
    const seen: { headersPending: boolean; session: boolean }[] = [];
    renderHook(
      () => {
        const { headersPending, session } = useAuth();
        seen.push({ headersPending, session: session !== null });
      },
      { wrapper },
    );
    expect(seen[0]?.headersPending).toBe(true);
    expect(seen.some((render) => !render.headersPending && !render.session)).toBe(false);
    expect(seen.at(-1)).toEqual({ headersPending: false, session: true });
  });

  it("keeps the static demo's guest session and never asks Supabase, whatever the env says", () => {
    flags.static = true;
    storeSession();
    const { result } = renderAuth();
    expect(result.current.mode).toBe("stub");
    expect(result.current.session?.user.email).toBe("demo@semantra.app");
    expect(fake.state.asked).toBe(0);
  });
});

// Review nit: a production build that forgets VITE_AUTH_MODE must not sign everyone in as the
// shared stub user. Development keeps the stub as its default.
describe("the auth mode", () => {
  const modeWith = (value: string | undefined, prod: boolean) => {
    vi.stubEnv("VITE_AUTH_MODE", value);
    vi.stubEnv("PROD", prod);
    const { result, unmount } = renderAuth();
    const mode = result.current.mode;
    unmount();
    return mode;
  };

  it("is supabase in a production build unless stub is asked for by name", () => {
    expect(modeWith(undefined, true)).toBe("supabase");
    expect(modeWith("", true)).toBe("supabase");
    expect(modeWith("Stub ", true)).toBe("supabase");
    expect(modeWith("stub", true)).toBe("stub");
    expect(modeWith("supabase", true)).toBe("supabase");
  });

  it("is stub in development unless supabase is asked for", () => {
    expect(modeWith(undefined, false)).toBe("stub");
    expect(modeWith("supabase", false)).toBe("supabase");
  });
});

describe("what the server sees", () => {
  // The server in stub mode refuses any Authorization header, and signing in unlocks nothing yet:
  // an Account's session adds no header to the app's own server calls.
  it("sends nothing for a Supabase session, and the stub id for a stub one", () => {
    expect(getAuthHeaders({ user: { id: "u1", email: null }, accessToken: "token", isStub: false })).toEqual({});
    expect(getAuthHeaders({ user: { id: "dev", email: null }, isStub: true })).toEqual({ "x-user-id": "dev" });
    expect(getAuthHeaders(null)).toEqual({});
  });

  // #218 review, finding 3: the server's data is keyed by who it sees, which an Account is not.
  it("names the stub user, and nobody for an Account or no session", () => {
    expect(requestUserId({ user: { id: "dev", email: null }, isStub: true })).toBe("dev");
    expect(requestUserId({ user: { id: "u1", email: null }, accessToken: "token", isStub: false })).toBeNull();
    expect(requestUserId(null)).toBeNull();
  });
});

// Plugin spec R24 (ticket 012 review): inside a host the window can never leave for the provider.
describe("AuthProvider inside a host (Obsidian)", () => {
  it("signs in through the system browser: never a signInWithOAuth without skipBrowserRedirect", async () => {
    const { setHost } = await import("@/shared/host/currentHost");
    const { createHostValue } = await import("@/shared/host/hostPort");
    const { browserStorage } = await import("@/shared/host/browserStorage");
    const openExternal = vi.fn();
    const undo = setHost({
      kind: "obsidian",
      vault: createHostValue(null),
      activeNote: createHostValue<string | null>(null),
      theme: createHostValue({ mode: "dark" as const }),
      storage: browserStorage,
      onCommand: () => () => undefined,
      openExternal,
    });
    fake.state.signInWithOAuth.mockImplementation(async () => ({
      data: { url: "https://example.supabase.co/auth/v1/authorize?provider=github" },
      error: null,
    }));
    try {
      const { result } = renderAuth();
      let problem: unknown = "unset";
      await act(async () => {
        problem = await result.current.signInWithProvider("github", "/scene");
      });
      expect(problem).toBeNull();
      expect(fake.state.signInWithOAuth).toHaveBeenCalledTimes(1);
      for (const [options] of fake.state.signInWithOAuth.mock.calls) {
        expect(options).toMatchObject({ options: { skipBrowserRedirect: true } });
      }
      expect(openExternal).toHaveBeenCalledWith("https://example.supabase.co/auth/v1/authorize?provider=github");
      // No provider round trip reloads this window, so there is no path to keep for one.
      expect(sessionStorage.getItem(SIGN_IN_RETURN_KEY)).toBeNull();
    } finally {
      undo();
    }
  });
});
