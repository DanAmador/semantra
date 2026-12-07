import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

import { describe, expect, it } from "vitest";

/**
 * #242: the shell, the dock, the Panels and the Workspace pages import one way. Every import from
 * one of these four folders into a folder that must not be imported back is an edge. The test
 * fails on any such edge. The dock reads the phone check from `@/shared/hooks/useIsPhone`, the
 * shell its words from `@/shared/copy/workspaceCopy`, and the Panels get their menu from the dock
 * as a prop.
 */
const SRC = resolve(__dirname);
const ZONES = {
  dock: "features/scene/dock/",
  shell: "features/shell/",
  pages: "features/workspace-pages/",
  panels: "features/scene/panels/",
} as const;
const FORBIDDEN: [keyof typeof ZONES, keyof typeof ZONES][] = [
  ["dock", "shell"],
  ["shell", "pages"],
  ["panels", "dock"],
];

const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (name === "node_modules") return [];
    return statSync(full).isDirectory() ? walk(full) : /\.(ts|tsx)$/.test(name) ? [full] : [];
  });

const zoneOf = (rel: string): keyof typeof ZONES | null =>
  (Object.keys(ZONES) as (keyof typeof ZONES)[]).find((z) => rel.startsWith(ZONES[z])) ?? null;

const edges = (): string[] => {
  const out: string[] = [];
  for (const file of walk(SRC)) {
    const rel = relative(SRC, file).split("\\").join("/");
    const from = zoneOf(rel);
    if (!from) continue;
    const text = readFileSync(file, "utf8");
    for (const m of text.matchAll(/(?:from|import)\s*\(?\s*["']([^"']+)["']/g)) {
      const spec = m[1];
      const target = spec.startsWith("@/")
        ? spec.slice(2)
        : spec.startsWith(".")
          ? relative(SRC, resolve(dirname(file), spec)).split("\\").join("/")
          : null;
      if (!target) continue;
      const to = zoneOf(`${target}/`.replace(/\/\/$/, "/"));
      if (to && FORBIDDEN.some(([a, b]) => a === from && b === to)) out.push(`${rel} -> ${target}`);
    }
  }
  return out.sort();
};

describe("layering (#242)", () => {
  it("has no import from the dock to the shell, the shell to the Workspace pages, or the Panels to the dock", () => {
    expect(edges()).toEqual([]);
  });
});
