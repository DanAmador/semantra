// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, describe, expect, it, vi } from "vitest";

import { THEME_ATTRIBUTE, THEME_STORAGE_KEY } from "./themeStore";

/**
 * `index.html` sets `<html data-theme>` with a tiny inline script before the
 * stylesheet paints, so the page never flashes the wrong theme on load. These
 * tests run that exact script against a stubbed browser.
 */

const here = dirname(fileURLToPath(import.meta.url));
const indexHtml = readFileSync(resolve(here, "../../../../index.html"), "utf8");

const bootScript = (() => {
  const scripts = [...indexHtml.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((match) => match[1]!);
  const script = scripts.find((source) => source.includes(THEME_STORAGE_KEY));
  if (!script) throw new Error("index.html has no inline theme script");
  return script;
})();

const runBootScript = ({
  stored,
  osDark,
  storageThrows = false,
}: {
  stored?: string;
  osDark: boolean;
  storageThrows?: boolean;
}) => {
  const storage = {
    getItem: (key: string) => {
      if (storageThrows) throw new Error("SecurityError");
      return key === THEME_STORAGE_KEY ? (stored ?? null) : null;
    },
  };
  vi.stubGlobal("localStorage", storage);
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: osDark && query === "(prefers-color-scheme: dark)" }));
  new Function(bootScript)();
  return document.documentElement.getAttribute(THEME_ATTRIBUTE);
};

afterEach(() => {
  vi.unstubAllGlobals();
  document.documentElement.removeAttribute(THEME_ATTRIBUTE);
});

describe("index.html theme boot script", () => {
  it("runs before the app's module script", () => {
    expect(indexHtml.indexOf(THEME_STORAGE_KEY)).toBeLessThan(indexHtml.indexOf('type="module"'));
  });

  it("follows the OS when nothing is stored", () => {
    expect(runBootScript({ osDark: true })).toBe("dark");
    expect(runBootScript({ osDark: false })).toBe("light");
  });

  it("a remembered choice wins over the OS", () => {
    expect(runBootScript({ stored: "light", osDark: true })).toBe("light");
    expect(runBootScript({ stored: "dark", osDark: false })).toBe("dark");
  });

  it("ignores a stored value it does not know", () => {
    expect(runBootScript({ stored: "neon", osDark: true })).toBe("dark");
  });

  it("survives a localStorage that throws", () => {
    expect(runBootScript({ osDark: true, storageThrows: true })).toBe("dark");
    expect(runBootScript({ osDark: false, storageThrows: true })).toBe("light");
  });
});
