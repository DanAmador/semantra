// packages/web/src/shared/host/browserHost.ts
import type { VaultIndexSnapshot } from "@semantra/core";

import { browserStorage } from "./browserStorage";
import { createHostCommands, createHostValue, type HostPort, type HostTheme, type HostValue } from "./hostPort";

import { useThemeStore, type ThemeName } from "@/shared/lib/theme/themeStore";

const THEMES: Record<ThemeName, HostTheme> = { light: { mode: "light" }, dark: { mode: "dark" } };

/** The app's own theme, as a host value: a browser lends no colours, only the mode the app chose. */
const appTheme: HostValue<HostTheme> = {
  get: () => THEMES[useThemeStore.getState().theme],
  subscribe: (listener) =>
    useThemeStore.subscribe((state, previous) => {
      if (state.theme !== previous.theme) listener(THEMES[state.theme]);
    }),
};

/** Semantra in a browser tab: the default host, under which the app behaves as it always has. */
export const browserHost: HostPort = {
  kind: "browser",
  vault: createHostValue<VaultIndexSnapshot | null>(null),
  activeNote: createHostValue<string | null>(null),
  theme: appTheme,
  storage: browserStorage,
  onCommand: createHostCommands().onCommand,
};
