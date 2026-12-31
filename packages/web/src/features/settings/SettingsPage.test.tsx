// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { SettingsPage } from "./SettingsPage";
import { SETTINGS_SECTIONS } from "./settingsSections";

import { useDevModeStore } from "@/shared/config/devMode";
import { browserHost } from "@/shared/host/browserHost";
import { setHost } from "@/shared/host/currentHost";
import type { HostPort } from "@/shared/host/hostPort";
import { THEME_ATTRIBUTE, THEME_STORAGE_KEY, useThemeStore } from "@/shared/lib/theme/themeStore";

type Session = { user: { id: string; email: string | null; name?: string | null } } | null;
interface AuthState {
  session: Session;
  loading: boolean;
  signOut: () => Promise<void>;
}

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

const authedFetch = vi.hoisted(() => vi.fn<(path: string, init?: RequestInit) => Promise<unknown>>());
vi.mock("@/shared/api/authedFetch", () => ({
  authedFetch: (path: string, init?: RequestInit) => authedFetch(path, init),
}));

const JANA = { user: { id: "u1", email: "jana@example.com", name: "Jana Weber" } };

const LoginProbe = () => {
  const state = useLocation().state as { from?: { pathname?: string } } | null;
  return <p>{`Signing in from ${state?.from?.pathname ?? "nowhere"}`}</p>;
};

const renderPage = () =>
  render(
    <MemoryRouter initialEntries={["/settings"]}>
      <Routes>
        <Route path="/settings" element={<SettingsPage />} />
        <Route path="/login" element={<LoginProbe />} />
      </Routes>
    </MemoryRouter>,
  );

const choice = (name: string) => within(screen.getByRole("radiogroup", { name: "Theme" })).getByRole("radio", { name });

const theme = () => document.documentElement.getAttribute(THEME_ATTRIBUTE);

beforeEach(() => {
  auth.reset();
  authedFetch.mockReset();
  authedFetch.mockResolvedValue({ plan: "free", share: 0, wantsPro: false });
  useThemeStore.getState().setPreference("system");
  useDevModeStore.setState({ devMode: false, perfOverlayEnabled: false });
});

afterEach(() => {
  cleanup();
  auth.reset();
  useThemeStore.getState().setPreference("system");
  useDevModeStore.setState({ devMode: false, perfOverlayEnabled: false });
});

// #178, #160 ruling 12: the theme left the toolbar for a Settings page open to everyone.
describe("SettingsPage", () => {
  it("is a Workbench page titled Settings, with a Card for the theme", () => {
    renderPage();
    expect(screen.getByRole("heading", { level: 1, name: "Settings" })).toBeTruthy();
    expect(screen.getByRole("heading", { level: 2, name: "Theme" })).toBeTruthy();
    expect(within(screen.getByRole("radiogroup", { name: "Theme" })).getAllByRole("radio").map((radio) => radio.textContent)).toEqual([
      "System",
      "Light",
      "Dark",
    ]);
  });

  it("starts on System, which follows the device, and says what the device asks for", () => {
    renderPage();
    expect(choice("System").getAttribute("aria-checked")).toBe("true");
    const { systemTheme } = useThemeStore.getState();
    expect(theme()).toBe(systemTheme);
    expect(screen.getByText(`Your device is set to ${systemTheme} right now.`)).toBeTruthy();
  });

  it("round-trips the choice through Dark and Light and back to System, which forgets it", () => {
    renderPage();
    const { systemTheme } = useThemeStore.getState();

    fireEvent.click(choice("Dark"));
    expect(useThemeStore.getState().preference).toBe("dark");
    expect(theme()).toBe("dark");
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe("dark");
    expect(choice("Dark").getAttribute("aria-checked")).toBe("true");
    expect(screen.queryByText(/Your device is set to/)).toBeNull();

    fireEvent.click(choice("Light"));
    expect(useThemeStore.getState().preference).toBe("light");
    expect(theme()).toBe("light");
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe("light");

    fireEvent.click(choice("System"));
    expect(useThemeStore.getState().preference).toBe("system");
    expect(theme()).toBe(systemTheme);
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBeNull();
    expect(choice("System").getAttribute("aria-checked")).toBe("true");
  });

  it("keeps a choice when it is pressed again", () => {
    renderPage();
    fireEvent.click(choice("Dark"));
    fireEvent.click(choice("Dark"));
    expect(useThemeStore.getState().preference).toBe("dark");
    expect(choice("Dark").getAttribute("aria-checked")).toBe("true");
  });

  // Spec R29, R33: Developer tools is a Settings switch over `devMode`; the perf overlay moved here from the View menu.
  describe("Developer tools", () => {
    it("is a Card with a switch bound to the dev mode store, off in a public build", () => {
      renderPage();
      expect(screen.getByRole("heading", { level: 2, name: "Developer tools" })).toBeTruthy();
      const toggle = screen.getByRole("switch", { name: "Developer tools" });
      expect(toggle.getAttribute("aria-checked")).toBe("false");

      fireEvent.click(toggle);
      expect(useDevModeStore.getState().devMode).toBe(true);
      expect(screen.getByRole("switch", { name: "Developer tools" }).getAttribute("aria-checked")).toBe("true");

      fireEvent.click(screen.getByRole("switch", { name: "Developer tools" }));
      expect(useDevModeStore.getState().devMode).toBe(false);
    });

    it("follows the store when the Ctrl+Shift+D shortcut (or anything else) flips it", () => {
      renderPage();
      act(() => useDevModeStore.getState().setDevMode(true));
      expect(screen.getByRole("switch", { name: "Developer tools" }).getAttribute("aria-checked")).toBe("true");
    });

    it("names only the key that switches it, no paragraph", () => {
      renderPage();
      const text = document.body.textContent ?? "";
      expect(text).toContain("Ctrl+Shift+D");
      expect(text).not.toContain("Draft layout");
      expect(text).not.toContain("\u2014");
    });

    it("shows a Performance overlay switch only while on, session only (not persisted)", () => {
      renderPage();
      expect(screen.queryByRole("switch", { name: "Performance overlay" })).toBeNull();

      fireEvent.click(screen.getByRole("switch", { name: "Developer tools" }));
      const overlay = screen.getByRole("switch", { name: "Performance overlay" });
      expect(overlay.getAttribute("aria-checked")).toBe("false");
      fireEvent.click(overlay);
      expect(useDevModeStore.getState().perfOverlayEnabled).toBe(true);
      expect(screen.getByRole("switch", { name: "Performance overlay" }).getAttribute("aria-checked")).toBe("true");

      fireEvent.click(screen.getByRole("switch", { name: "Developer tools" }));
      expect(screen.queryByRole("switch", { name: "Performance overlay" })).toBeNull();
    });
  });

  // #368: Account is first on Settings in builds with accounts; absent in builds without them.
  describe("Account", () => {
    it("opens on the Account section first when signed out, with a Sign in button to /login", () => {
      const { container } = renderPage();
      const sections = [...container.querySelectorAll("[data-settings-section]")].map((el) =>
        el.getAttribute("data-settings-section"),
      );
      expect(sections[0]).toBe("account");
      expect(screen.getByRole("heading", { level: 2, name: "Account" })).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Sign out" })).toBeNull();
      expect(authedFetch).not.toHaveBeenCalled();

      const signIn = screen.getByRole("link", { name: "Sign in" });
      expect(signIn.getAttribute("href")).toBe("/login");
      fireEvent.click(signIn);
      expect(screen.getByText("Signing in from /settings")).toBeTruthy();
    });

    it("shows name, email, Free plan, the Ask use bar, and Sign out when signed in", async () => {
      const signOut = vi.fn(async () => {
        auth.set({ session: null });
      });
      auth.set({ session: JANA, signOut });
      authedFetch.mockResolvedValue({ plan: "free", share: 0.34, wantsPro: false });

      renderPage();
      expect(screen.getByText("Jana Weber")).toBeTruthy();
      expect(screen.getByText("jana@example.com")).toBeTruthy();
      expect(await screen.findByText("Free")).toBeTruthy();
      expect(screen.getByText("About a third of this month used")).toBeTruthy();
      expect(screen.getByRole("meter", { name: "Used this month" }).getAttribute("aria-valuetext")).toBe(
        "About a third of this month used",
      );

      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
      });
      expect(signOut).toHaveBeenCalledTimes(1);
      expect(screen.getByRole("link", { name: "Sign in" })).toBeTruthy();
    });

    it("shows Pro when the server reports a Pro plan", async () => {
      auth.set({ session: JANA });
      authedFetch.mockResolvedValue({ plan: "pro", share: 0.5, wantsPro: false });

      renderPage();
      expect(await screen.findByText("Pro")).toBeTruthy();
      expect(screen.getByText("About half of this month used")).toBeTruthy();
    });

    it("omits the Account section in a build without accounts", () => {
      const { container } = render(
        <MemoryRouter>
          <SettingsPage abilities={{ embedded: false, hostTheme: false, accounts: false }} />
        </MemoryRouter>,
      );
      expect(container.querySelector('[data-settings-section="account"]')).toBeNull();
      expect(screen.queryByRole("heading", { level: 2, name: "Account" })).toBeNull();
      expect(screen.queryByRole("link", { name: "Sign in" })).toBeNull();
      expect(screen.getByRole("heading", { level: 2, name: "Theme" })).toBeTruthy();
    });
  });

  // #172: the page renders from a list; a feature adds a section in one line, and each says where it shows.
  describe("section list", () => {
    it("shows a fake section added in one line", () => {
      render(
        <MemoryRouter>
          <SettingsPage sections={[...SETTINGS_SECTIONS, { id: "fake", title: "Fake", component: () => <p>Fake body</p>, visible: () => true }]} />
        </MemoryRouter>,
      );
      expect(screen.getByText("Fake body")).toBeTruthy();
      expect(screen.getByRole("heading", { level: 2, name: "Theme" })).toBeTruthy();
    });

    it("hides the Theme section with an Obsidian host, and keeps the rest", () => {
      render(
        <MemoryRouter>
          <SettingsPage abilities={{ embedded: true, hostTheme: true, accounts: false }} />
        </MemoryRouter>,
      );
      expect(screen.queryByRole("heading", { level: 2, name: "Theme" })).toBeNull();
      expect(screen.queryByRole("radiogroup", { name: "Theme" })).toBeNull();
      expect(screen.getByRole("heading", { level: 2, name: "Developer tools" })).toBeTruthy();
    });

    it("reads the abilities from the current host: Theme is absent once an Obsidian host is set", () => {
      const undo = setHost({ ...browserHost, kind: "obsidian" } as HostPort);
      try {
        renderPage();
        expect(screen.queryByRole("radiogroup", { name: "Theme" })).toBeNull();
      } finally {
        undo();
      }
    });
  });
});
