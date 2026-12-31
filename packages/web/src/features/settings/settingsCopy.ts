import type { ThemeName, ThemePreference } from "@/shared/lib/theme/themeStore";

/** The Settings page's words (#178). No em dashes. */
export const SETTINGS_COPY = {
  title: "Settings",
  account: {
    heading: "Account",
    signedOutDescription: "Sign in to save, share and ask questions for free every month.",
    signIn: "Sign in",
    signOut: "Sign out",
    signingOut: "Signing out…",
    askHeading: "Ask",
    plans: {
      free: "Free",
      pro: "Pro",
    },
  },
  theme: {
    heading: "Theme",
    description: "System follows your device's light or dark setting, and changes when it does.",
    options: { system: "System", light: "Light", dark: "Dark" } satisfies Record<ThemePreference, string>,
    /** Under the choice while it is System: what the device asks for now. */
    systemNow: {
      light: "Your device is set to light right now.",
      dark: "Your device is set to dark right now.",
    } satisfies Record<ThemeName, string>,
  },
  scene: { heading: "Scene" },
  /** Developer tools (spec R29, R33, F22): one flag; under the name, only the key that switches it. */
  developerTools: {
    heading: "Developer tools",
    description: "Ctrl+Shift+D",
    perfOverlay: {
      heading: "Performance overlay",
      description: "Frame rate and render cost over the Scene. For this visit only.",
    },
  },
} as const;
