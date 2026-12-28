// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { FolderOpen } from "lucide-react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { AccountMenuPage } from "./accountMenuPages";
import { AccountSlot } from "./AccountSlot";

type Session = { user: { id: string; email: string | null; name?: string | null } } | null;
interface AuthState {
  session: Session;
  loading: boolean;
  signOut: () => Promise<void>;
}
/** `useAuth`, as a little store: a change re-renders the slot, as the provider's would. */
const auth = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  const initial = (): AuthState => ({ session: null, loading: false, signOut: async () => {} });
  const store = {
    state: initial(),
    set(patch: Partial<AuthState>) {
      store.state = { ...store.state, ...patch };
      listeners.forEach((listener) => listener());
    },
    reset() {
      store.state = initial();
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
  return { useAuth: () => useSyncExternalStore(auth.subscribe, () => auth.state) };
});

const JANA = { user: { id: "u1", email: "jana@example.com", name: "Jana Weber" } };

/** Where the sign-in page was told the visitor came from. */
const LoginProbe = () => {
  const state = useLocation().state as { from?: { pathname?: string } } | null;
  return <p>{`Signing in from ${state?.from?.pathname ?? "nowhere"}`}</p>;
};

const Where = () => <p data-testid="where">{useLocation().pathname}</p>;

const renderSlot = (at = "/scene", pages?: readonly AccountMenuPage[]) =>
  render(
    <MemoryRouter initialEntries={[at]}>
      <Routes>
        <Route path="/login" element={<LoginProbe />} />
        <Route
          path="*"
          element={
            <>
              <AccountSlot pages={pages} />
              <Where />
            </>
          }
        />
      </Routes>
    </MemoryRouter>,
  );

const openMenu = async () => {
  const trigger = screen.getByRole("button", { name: "Account: Jana Weber" });
  trigger.focus();
  fireEvent.click(trigger);
  const menu = await screen.findByRole("dialog", { name: "Account" });
  return { trigger, menu };
};

afterEach(() => {
  cleanup();
  auth.reset();
});

// #218 (#169 rulings 3 and 10): one Sign in button, or your initials and the Account menu.
describe("AccountSlot", () => {
  it("is one Sign in link to /login when signed out, telling it where the visitor was", () => {
    renderSlot("/shared/abc");
    const signIn = screen.getByRole("link", { name: "Sign in" });
    expect(signIn.getAttribute("href")).toBe("/login");
    expect(signIn.getAttribute("title")).toBe("Sign in with Google or GitHub");
    expect(screen.getAllByRole("link")).toHaveLength(1);
    expect(screen.queryByRole("button")).toBeNull();

    fireEvent.click(signIn);
    expect(screen.getByText("Signing in from /shared/abc")).toBeTruthy();
  });

  it("shows nothing while the session is not known yet", () => {
    auth.set({ loading: true });
    renderSlot();
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("shows your initials when signed in, on a button that opens the Account menu", () => {
    auth.set({ session: JANA });
    renderSlot();
    const trigger = screen.getByRole("button", { name: "Account: Jana Weber" });
    expect(trigger.textContent).toBe("JW");
    expect(trigger.getAttribute("title")).toBe("Your Account");
    expect(trigger.getAttribute("aria-haspopup")).toBe("dialog");
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
  });

  it("names the button by the email, then plainly, when the provider gave no name", () => {
    auth.set({ session: { user: { id: "u1", email: "dev@local.semantra" } } });
    renderSlot();
    expect(screen.getByRole("button", { name: "Account: dev@local.semantra" }).textContent).toBe("D");
    cleanup();
    auth.set({ session: { user: { id: "u1", email: null, name: null } } });
    renderSlot();
    expect(screen.getByRole("button", { name: "Account" })).toBeTruthy();
  });

  it("opens a menu with your name and email, Workspaces (#219) and Sign out", async () => {
    auth.set({ session: JANA });
    renderSlot();
    const { trigger, menu } = await openMenu();
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    expect(within(menu).getByText("Jana Weber")).toBeTruthy();
    expect(within(menu).getByText("jana@example.com")).toBeTruthy();
    expect(within(menu).getByRole("link", { name: "Workspaces" }).getAttribute("href")).toBe("/workspaces");
    // Not built yet (#221), so not offered.
    expect(within(menu).queryByText("Account and billing")).toBeNull();
    expect(within(menu).getByRole("button", { name: "Sign out" })).toBeTruthy();
  });

  it("puts the focus on Sign out when no page is built", async () => {
    auth.set({ session: JANA });
    renderSlot("/scene", [{ label: "Account and billing", icon: FolderOpen, to: null }]);
    const { menu } = await openMenu();
    expect(within(menu).queryByRole("link")).toBeNull();
    const signOut = within(menu).getByRole("button", { name: "Sign out" });
    await waitFor(() => expect(document.activeElement).toBe(signOut));
  });

  it("shows an entry once its page has an address, and goes there, closing the menu", async () => {
    auth.set({ session: JANA });
    renderSlot("/scene", [
      { label: "Workspaces", icon: FolderOpen, to: "/workspaces" },
      { label: "Account and billing", icon: FolderOpen, to: null },
    ]);
    const { menu } = await openMenu();
    expect(within(menu).queryByText("Account and billing")).toBeNull();
    const workspaces = within(menu).getByRole("link", { name: "Workspaces" });
    // The first entry takes the focus as the menu opens.
    await waitFor(() => expect(document.activeElement).toBe(workspaces));
    fireEvent.click(workspaces);
    expect(screen.getByTestId("where").textContent).toBe("/workspaces");
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Account" })).toBeNull());
  });

  it("steps through the menu with the arrow keys, Home and End", async () => {
    auth.set({ session: JANA });
    renderSlot("/scene", [{ label: "Workspaces", icon: FolderOpen, to: "/workspaces" }]);
    const { menu } = await openMenu();
    const workspaces = within(menu).getByRole("link", { name: "Workspaces" });
    const signOut = within(menu).getByRole("button", { name: "Sign out" });
    await waitFor(() => expect(document.activeElement).toBe(workspaces));
    fireEvent.keyDown(workspaces, { key: "ArrowDown" });
    expect(document.activeElement).toBe(signOut);
    fireEvent.keyDown(signOut, { key: "ArrowDown" });
    expect(document.activeElement).toBe(workspaces);
    fireEvent.keyDown(workspaces, { key: "ArrowUp" });
    expect(document.activeElement).toBe(signOut);
    fireEvent.keyDown(signOut, { key: "Home" });
    expect(document.activeElement).toBe(workspaces);
    fireEvent.keyDown(workspaces, { key: "End" });
    expect(document.activeElement).toBe(signOut);
  });

  it("closes on Escape and gives the focus back to the initials", async () => {
    auth.set({ session: JANA });
    renderSlot();
    const { trigger, menu } = await openMenu();
    await waitFor(() => expect(menu.contains(document.activeElement)).toBe(true));
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Account" })).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(trigger));
  });

  it("signs out, stays on the Scene, and puts the focus on Sign in", async () => {
    auth.set({ session: JANA });
    let signedOut = 0;
    auth.set({
      signOut: async () => {
        signedOut += 1;
        auth.set({ session: null });
      },
    });
    renderSlot("/scene");
    const { menu } = await openMenu();
    await act(async () => {
      fireEvent.click(within(menu).getByRole("button", { name: "Sign out" }));
    });
    expect(signedOut).toBe(1);
    const signIn = await screen.findByRole("link", { name: "Sign in" });
    await waitFor(() => expect(document.activeElement).toBe(signIn));
    expect(screen.getByTestId("where").textContent).toBe("/scene");
    expect(screen.queryByRole("dialog", { name: "Account" })).toBeNull();
  });

  // Supabase's order (#218 review): the menu closes and the initials take the focus back at once;
  // the session goes only when Supabase has answered, and then Sign in takes the focus.
  it("keeps the focus on the initials while signing out takes a round trip, then puts it on Sign in", async () => {
    auth.set({ session: JANA });
    let answer: () => void = () => {};
    auth.set({
      signOut: () =>
        new Promise<void>((resolve) => {
          answer = () => {
            auth.set({ session: null });
            resolve();
          };
        }),
    });
    renderSlot("/scene");
    const { trigger, menu } = await openMenu();
    fireEvent.click(within(menu).getByRole("button", { name: "Sign out" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Account" })).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(trigger));

    await act(async () => answer());
    const signIn = await screen.findByRole("link", { name: "Sign in" });
    await waitFor(() => expect(document.activeElement).toBe(signIn));
  });

  it("returns to the Scene after signing out anywhere else", async () => {
    auth.set({ session: JANA });
    auth.set({
      signOut: async () => {
        auth.set({ session: null });
      },
    });
    renderSlot("/settings");
    const { menu } = await openMenu();
    await act(async () => {
      fireEvent.click(within(menu).getByRole("button", { name: "Sign out" }));
    });
    expect(screen.getByTestId("where").textContent).toBe("/scene");
  });
});

// Plugin spec R24 (ticket 012 review): inside a host, Sign in opens the host's sign-in dialog.
describe("AccountSlot inside a host (Obsidian)", () => {
  afterEach(() => {
    cleanup();
    auth.reset();
  });

  it("opens the host's sign-in dialog, with neutral words, and never leaves for /login", async () => {
    const { setHost } = await import("@/shared/host/currentHost");
    const { createHostValue } = await import("@/shared/host/hostPort");
    const { browserStorage } = await import("@/shared/host/browserStorage");
    const { useOpenInSemantraStore } = await import("@/features/host-vault/hostSignInStore");
    const undo = setHost({
      kind: "obsidian",
      vault: createHostValue(null),
      activeNote: createHostValue<string | null>(null),
      theme: createHostValue({ mode: "dark" as const }),
      storage: browserStorage,
      onCommand: () => () => undefined,
    });
    try {
      renderSlot("/scene");
      fireEvent.click(screen.getByRole("link", { name: "Sign in" }));
      expect(useOpenInSemantraStore.getState()).toEqual({ signInOpen: true, pending: false });
      expect(screen.getByTestId("where").textContent).toBe("/scene");
    } finally {
      undo();
      useOpenInSemantraStore.setState({ signInOpen: false, pending: false });
    }
  });
});
