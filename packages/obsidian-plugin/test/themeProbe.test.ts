// eslint-disable-next-line import/no-unresolved -- packages/web runs these tests and has vitest
import { describe, expect, it, vi } from "vitest";

import { OBSIDIAN_COLOR_VARIABLES, themeFrom, tryReadTheme } from "../src/host/themeProbe";

describe("reading Obsidian's theme (plugin spec §9)", () => {
  it("resolves each variable, leaves out one the theme does not define, and reads fonts and radius", () => {
    const defined: Record<string, string> = { "--background-primary": "rgb(1, 2, 3)", "--interactive-accent": "rgb(9, 9, 9)" };
    const resolve = (css: string) => {
      const name = /var\((--[\w-]+), rgb\(1, 2, 4\)\)/.exec(css);
      return name ? defined[name[1]!] ?? "rgb(1, 2, 4)" : "";
    };
    const variable = (name: string) => ({ "--font-interface": " Inter ", "--radius-m": "8px" })[name] ?? "";
    const theme = themeFrom(resolve, variable, true);
    expect(OBSIDIAN_COLOR_VARIABLES.background).toBe("--background-primary");
    expect(theme).toEqual({
      mode: "dark",
      colors: { background: "rgb(1, 2, 3)", accent: "rgb(9, 9, 9)" },
      fonts: { interface: "Inter", monospace: undefined },
      radius: "8px",
    });
  });

  // F8: the theme is read while the plugin loads; a read that throws must not fail the load.
  it("tryReadTheme hands back the theme, or null with a warning when reading it throws", () => {
    expect(tryReadTheme(() => ({ mode: "dark" }))).toEqual({ mode: "dark" });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    expect(
      tryReadTheme(() => {
        throw new Error("no computed style");
      }),
    ).toBeNull();
    expect(warn).toHaveBeenCalledOnce();
    warn.mockRestore();
  });
});
