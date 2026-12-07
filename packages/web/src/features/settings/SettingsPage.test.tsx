// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { SettingsPage } from "./SettingsPage";
import { SETTINGS_SECTIONS } from "./settingsSections";

import { useDevModeStore } from "@/shared/config/devMode";
import { browserHost } from "@/shared/host/browserHost";
import { setHost } from "@/shared/host/currentHost";
import type { HostPort } from "@/shared/host/hostPort";
import { THEME_ATTRIBUTE, THEME_STORAGE_KEY, useThemeStore } from "@/shared/lib/theme/themeStore";

const renderPage = () =>
  render(
    <MemoryRouter initialEntries={["/settings"]}>
      <SettingsPage />
    </MemoryRouter>,
  );

const choice = (name: string) => within(screen.getByRole("radiogroup", { name: "Theme" })).getByRole("radio", { name });

const theme = () => document.documentElement.getAttribute(THEME_ATTRIBUTE);

beforeEach(() => {
  useThemeStore.getState().setPreference("system");
  useDevModeStore.setState({ devMode: false, perfOverlayEnabled: false });
});

afterEach(() => {
  cleanup();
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
          <SettingsPage abilities={{ embedded: true, hostTheme: true }} />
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
