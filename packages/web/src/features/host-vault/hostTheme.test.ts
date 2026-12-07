// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";

import { startHostTheme } from "./hostTheme";

import { setAppScope } from "@/shared/host/appScope";
import { browserHost } from "@/shared/host/browserHost";
import { createHostValue, type HostTheme } from "@/shared/host/hostPort";
import { resolveTheme, useThemeStore } from "@/shared/lib/theme/themeStore";

const setup = (initial: HostTheme) => {
  const root = document.body.appendChild(document.createElement("div"));
  const portals = document.body.appendChild(document.createElement("div"));
  const undoScope = setAppScope({ root, portals });
  const theme = createHostValue<HostTheme>(initial);
  const stop = startHostTheme({ ...browserHost, kind: "obsidian", theme });
  return { root, portals, theme, stop, undoScope };
};

describe("the host's theme on the app (plugin spec §9, R21)", () => {
  afterEach(() => {
    useThemeStore.setState({ preference: "system", systemTheme: "light", theme: "light" });
    document.body.innerHTML = "";
  });

  it("themes the root and the portals, and follows each change", () => {
    const { root, portals, theme, stop, undoScope } = setup({ mode: "dark", colors: { background: "rgb(30, 30, 30)" } });
    for (const element of [root, portals]) {
      expect(element.dataset.theme).toBe("dark");
      expect(element.style.getPropertyValue("--background")).toBe("0 0% 11.8%");
    }
    theme.set({ mode: "light", colors: { background: "rgb(255, 255, 255)" } });
    expect(portals.dataset.theme).toBe("light");
    expect(portals.style.getPropertyValue("--background")).toBe("0 0% 100%");
    stop();
    undoScope();
  });

  it("holds the host's mode in the theme store, so the OS's scheme cannot put its own back", () => {
    const { theme, stop, undoScope } = setup({ mode: "dark" });
    expect(useThemeStore.getState().theme).toBe("dark");
    // The store's OS-scheme listener resolves the theme from the preference: whatever the OS says, it stays the host's.
    expect(resolveTheme(useThemeStore.getState().preference, "light")).toBe("dark");
    theme.set({ mode: "light" });
    expect(resolveTheme(useThemeStore.getState().preference, "dark")).toBe("light");
    stop();
    undoScope();
  });

  it("stops: a later change is not heard, and the elements lose the theme", () => {
    const { root, theme, stop, undoScope } = setup({ mode: "dark", colors: { background: "rgb(30, 30, 30)" } });
    stop();
    expect(root.dataset.theme).toBeUndefined();
    expect(root.style.getPropertyValue("--background")).toBe("");
    theme.set({ mode: "light", colors: { background: "rgb(255, 255, 255)" } });
    expect(root.dataset.theme).toBeUndefined();
    undoScope();
  });
});
