import type { HostColorRole, HostTheme } from "../../../web/src/shared/host/hostPort";

/** Obsidian's documented theme variables, by the role the app maps them to (plugin spec §9). */
export const OBSIDIAN_COLOR_VARIABLES: Record<HostColorRole, string> = {
  background: "--background-primary",
  backgroundAlt: "--background-primary-alt",
  surface: "--background-secondary",
  border: "--background-modifier-border",
  borderHover: "--background-modifier-border-hover",
  text: "--text-normal",
  textMuted: "--text-muted",
  textFaint: "--text-faint",
  textAccent: "--text-accent",
  accent: "--interactive-accent",
  onAccent: "--text-on-accent",
  error: "--text-error",
  graphNode: "--graph-node",
  graphLine: "--graph-line",
  graphText: "--graph-text",
  graphTag: "--graph-node-tag",
  graphFocused: "--graph-node-focused",
  graphUnresolved: "--graph-node-unresolved",
};

/** A colour no theme picks: a variable that resolves to it is one the theme does not define. */
const SENTINEL = "rgb(1, 2, 4)";

/** The theme from two readers: a colour resolved through CSS, and a variable's raw text. Pure. */
export const themeFrom = (resolve: (cssColor: string) => string, variable: (name: string) => string, dark: boolean): HostTheme => {
  const colors: Partial<Record<HostColorRole, string>> = {};
  for (const [role, name] of Object.entries(OBSIDIAN_COLOR_VARIABLES) as [HostColorRole, string][]) {
    const value = resolve(`var(${name}, ${SENTINEL})`);
    if (value && value !== SENTINEL) colors[role] = value;
  }
  const text = (name: string) => variable(name).trim() || undefined;
  return {
    mode: dark ? "dark" : "light",
    colors,
    fonts: { interface: text("--font-interface"), monospace: text("--font-monospace") },
    radius: text("--radius-m"),
  };
};

/** The theme Obsidian shows now, resolved through a hidden probe in its own document. */
export const readObsidianTheme = (doc: Document, dark: boolean): HostTheme => {
  const probe = doc.body.createDiv();
  probe.setCssStyles({ position: "absolute", visibility: "hidden", pointerEvents: "none" });
  try {
    const view = doc.defaultView ?? window;
    return themeFrom(
      (color) => {
        probe.setCssStyles({ color });
        return view.getComputedStyle(probe).color;
      },
      (name) => view.getComputedStyle(doc.body).getPropertyValue(name),
      dark,
    );
  } finally {
    probe.remove();
  }
};

/**
 * Obsidian's theme, or null with a warning when reading it throws: the theme is read while the
 * plugin loads, and a failed read must not fail the load (F8). The last theme read stays.
 */
export const tryReadTheme = (read: () => HostTheme): HostTheme | null => {
  try {
    return read();
  } catch (error) {
    console.warn("Semantra could not read Obsidian's theme; it keeps the last one it read.", error);
    return null;
  }
};
