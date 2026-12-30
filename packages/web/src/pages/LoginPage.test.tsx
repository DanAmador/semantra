// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ComponentProps } from "react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import { LoginPage } from "./LoginPage";

import type { SignInProblem, SignInProvider } from "@/shared/auth/AuthProvider";
import { SIGN_IN_RETURN_KEY } from "@/shared/auth/signInReturn";
import { browserHost } from "@/shared/host/browserHost";
import { setHost } from "@/shared/host/currentHost";

type Session = { user: { id: string; email: string | null; name?: string | null } } | null;
interface AuthState {
  session: Session;
  loading: boolean;
  mode: "stub" | "supabase";
  signInWithProvider: (provider: SignInProvider, returnTo: string) => Promise<SignInProblem | null>;
  finishSignIn: () => Promise<SignInProblem | null>;
}
/** `useAuth`, as a little store: a change re-renders the page, as the provider's would. */
const auth = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  const initial = (): AuthState => ({
    session: null,
    loading: false,
    mode: "supabase",
    // In supabase mode the page leaves for the provider: the promise never matters after that.
    signInWithProvider: async () => null,
    finishSignIn: async () => null,
  });
  const store = {
    state: initial(),
    calls: [] as [SignInProvider, string][],
    set(patch: Partial<AuthState>) {
      store.state = { ...store.state, ...patch };
      listeners.forEach((listener) => listener());
    },
    reset() {
      store.state = initial();
      store.calls = [];
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  return store;
});
vi.mock("@/shared/auth/AuthProvider", async () => {
  const { useSyncExternalStore } = await import("react");
  return {
    useAuth: () => {
      const state = useSyncExternalStore(auth.subscribe, () => auth.state);
      return {
        ...state,
        signInWithProvider: (provider: SignInProvider, returnTo: string) => {
          auth.calls.push([provider, returnTo]);
          return state.signInWithProvider(provider, returnTo);
        },
      };
    },
  };
});

const JANA = { user: { id: "u1", email: "jana@example.com", name: "Jana Weber" } };

const Landed = () => {
  const { pathname, search } = useLocation();
  return <p data-testid="landed">{`${pathname}${search}`}</p>;
};
const LoginAddress = () => <p data-testid="address">{useLocation().search}</p>;

type Entry = NonNullable<ComponentProps<typeof MemoryRouter>["initialEntries"]>[number];

const renderLogin = (entry: Entry = "/login") =>
  render(
    <MemoryRouter initialEntries={[entry]}>
      <Routes>
        <Route
          path="/login"
          element={
            <>
              <LoginPage />
              <LoginAddress />
            </>
          }
        />
        <Route path="*" element={<Landed />} />
      </Routes>
    </MemoryRouter>,
  );

const fromShare = { pathname: "/login", state: { from: { pathname: "/shared/abc", search: "", hash: "" } } };

afterEach(() => {
  cleanup();
  auth.reset();
  sessionStorage.clear();
});

// #218: /login offers Google and GitHub and nothing else, and comes back where you were.
describe("LoginPage", () => {
  it("offers Google and GitHub, and nothing else: no email, no password, no magic link", () => {
    renderLogin();
    expect(screen.getByRole("heading", { level: 1, name: "Sign in" })).toBeTruthy();
    expect(screen.getAllByRole("button").map((button) => button.textContent?.trim())).toEqual([
      "Continue with Google",
      "Continue with GitHub",
    ]);
    expect(screen.queryAllByRole("textbox")).toHaveLength(0);
    expect(document.querySelector("input")).toBeNull();
    expect(screen.getByText("With your Google or GitHub account. There is no password to make.")).toBeTruthy();
    expect(document.title).toBe("Sign in · Semantra");
  });

  it("says that signing in lets you save, share and ask questions for free every month", () => {
    renderLogin();
    expect(screen.getByText("Signing in lets you save, share and ask questions for free every month.")).toBeTruthy();
  });

  it("starts the provider with where the visitor came from, and says it is on its way", async () => {
    renderLogin(fromShare);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Continue with GitHub" }));
    });
    expect(auth.calls).toEqual([["github", "/shared/abc"]]);
    const opening = screen.getByRole("button", { name: "Opening GitHub…" });
    expect(opening.hasAttribute("disabled")).toBe(true);
    expect(screen.getByRole("button", { name: "Continue with Google" }).hasAttribute("disabled")).toBe(true);
  });

  // Ask opens this page in a tab of its own, so the graph in the first one stays: it never becomes a second Scene.
  it("in a tab opened by Ask, closes itself when signed in, and says where the graph is if it cannot", () => {
    const close = vi.spyOn(window, "close").mockImplementation(() => {});
    const { unmount } = renderLogin("/login?tab=ask");
    expect(screen.getByText(/free every month/)).toBeTruthy();
    unmount();
    // The provider's return, without the mark in its address.
    renderLogin("/login?code=one-time");
    act(() => auth.set({ session: JANA }));
    expect(close).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("heading", { level: 1, name: "You are signed in" })).toBeTruthy();
    expect(screen.queryByTestId("landed")).toBeNull();
    close.mockRestore();
  });

  it("forgets that mark on an ordinary visit in the same tab", () => {
    renderLogin("/login?tab=ask").unmount();
    renderLogin(fromShare);
    act(() => auth.set({ session: JANA }));
    expect(screen.getByTestId("landed").textContent).toBe("/shared/abc");
  });

  // F5: inside Obsidian the sign-in goes to the system browser and this window stays; no pageshow
  // ever comes, so the buttons are offered again as soon as the browser is on its way.
  it("inside another app, offers the buttons again once the system browser has the sign-in", async () => {
    const undo = setHost({ ...browserHost, kind: "obsidian" });
    try {
      renderLogin();
      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: "Continue with GitHub" }));
      });
      expect(auth.calls).toEqual([["github", "/scene"]]);
      expect(screen.getByRole("button", { name: "Continue with GitHub" }).hasAttribute("disabled")).toBe(false);
      expect(screen.getByRole("button", { name: "Continue with Google" }).hasAttribute("disabled")).toBe(false);
    } finally {
      undo();
    }
  });

  it("offers the buttons again when the browser's Back returns from the provider's page", async () => {
    renderLogin();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Continue with Google" }));
    });
    expect(screen.getByRole("button", { name: "Opening Google…" }).hasAttribute("disabled")).toBe(true);
    // A page restored from the back-forward cache keeps its state; `persisted` says it was.
    act(() => {
      window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true }));
    });
    expect(screen.getByRole("button", { name: "Continue with Google" }).hasAttribute("disabled")).toBe(false);
  });

  it("comes back to the Scene when nothing said where the visitor was", async () => {
    renderLogin();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Continue with Google" }));
    });
    expect(auth.calls).toEqual([["google", "/scene"]]);
  });

  it.each([
    ["did-not-start", "Sign in could not start. Check your connection and try again."],
    ["not-set-up", "Sign in is not set up in this build yet. Your work stays in this browser."],
  ] as const)("says so when the sign in could not start (%s), and lets you try again", async (problem, words) => {
    auth.set({ signInWithProvider: async () => problem });
    renderLogin();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Continue with Google" }));
    });
    expect(screen.getByRole("alert").textContent).toBe(words);
    expect(screen.getByRole("button", { name: "Continue with Google" }).hasAttribute("disabled")).toBe(false);
  });

  // #218 review: `from` is router state, so only an address in this app should get here; still, an
  // off-site one, however it is spelt, must lead to the Scene and nowhere else.
  it.each(["//evil.com", "/\t/evil.com", "https://evil.com/x", "/\\evil.com"])(
    "never sends the visitor off-site, whatever state.from says (%s)",
    async (pathname) => {
      renderLogin({ pathname: "/login", state: { from: { pathname, search: "", hash: "" } } });
      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: "Continue with Google" }));
      });
      expect(auth.calls).toEqual([["google", "/scene"]]);
      act(() => auth.set({ session: JANA }));
      expect(screen.getByTestId("landed").textContent).toBe("/scene");
    },
  );

  // Review nit: an attempt abandoned on the provider's page leaves its path in the tab; a later,
  // plain visit to /login goes by its own state, or to the Scene, not by that old path.
  it("forgets a path an abandoned attempt left, on a visit that is no provider's return", () => {
    sessionStorage.setItem(SIGN_IN_RETURN_KEY, "/workspace");
    renderLogin();
    expect(sessionStorage.getItem(SIGN_IN_RETURN_KEY)).toBeNull();
    act(() => auth.set({ session: JANA }));
    expect(screen.getByTestId("landed").textContent).toBe("/scene");
  });

  it("goes back where the visitor was as soon as they are signed in", () => {
    renderLogin(fromShare);
    act(() => auth.set({ session: JANA }));
    expect(screen.getByTestId("landed").textContent).toBe("/shared/abc");
  });

  it("goes straight back when already signed in", () => {
    auth.set({ session: JANA });
    renderLogin({ pathname: "/login", state: { from: { pathname: "/settings" } } });
    expect(screen.getByTestId("landed").textContent).toBe("/settings");
  });

  it("on the provider's return, waits for the code and then goes to the path kept for the round trip", async () => {
    sessionStorage.setItem(SIGN_IN_RETURN_KEY, "/shared/abc");
    let finish: (problem: SignInProblem | null) => void = () => {};
    auth.set({ finishSignIn: () => new Promise((resolve) => (finish = resolve)) });
    renderLogin("/login?code=one-time");
    expect(screen.getByRole("status", { name: "Signing you in…" })).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();

    act(() => auth.set({ session: JANA }));
    await act(async () => finish(null));
    expect(screen.getByTestId("landed").textContent).toBe("/shared/abc");
    expect(sessionStorage.getItem(SIGN_IN_RETURN_KEY)).toBeNull();
  });

  it("says the sign in did not finish when the code did not trade for a session, and offers the buttons again", async () => {
    auth.set({ finishSignIn: async () => "did-not-finish" });
    renderLogin("/login?code=stale");
    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toBe("Sign in did not finish, so you are not signed in. Try again."),
    );
    expect(screen.getByRole("button", { name: "Continue with Google" })).toBeTruthy();
    expect(screen.getByTestId("address").textContent).toBe("");
  });

  it("says the sign in did not finish when the provider sent back an error, with fixed words, and cleans the address", async () => {
    sessionStorage.setItem(SIGN_IN_RETURN_KEY, "/shared/abc");
    renderLogin("/login?error=access_denied&error_description=Call+this+number");
    expect(screen.getByRole("alert").textContent).toBe("Sign in did not finish, so you are not signed in. Try again.");
    expect(screen.queryByText(/Call this number/)).toBeNull();
    await waitFor(() => expect(screen.getByTestId("address").textContent).toBe(""));

    // Trying again keeps the way back the first try kept.
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Continue with Google" }));
    });
    expect(auth.calls).toEqual([["google", "/shared/abc"]]);
  });

  it("reads an error the provider put after the hash", () => {
    renderLogin("/login#error=server_error&error_description=x");
    expect(screen.getByRole("alert")).toBeTruthy();
  });

  it("waits quietly while the session is not known yet", () => {
    auth.set({ loading: true });
    renderLogin();
    expect(screen.getByRole("status", { name: "Loading…" })).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("says, in stub mode, that either button signs in as the local stub user", () => {
    auth.set({ mode: "stub" });
    renderLogin();
    expect(screen.getByText("Stub mode: either button signs you in as the local stub user.")).toBeTruthy();
  });
});
