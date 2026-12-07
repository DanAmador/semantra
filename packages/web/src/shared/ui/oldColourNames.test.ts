// @vitest-environment node
import { readdirSync, readFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

/**
 * The shared pieces use the theme's roles (background, card, foreground, muted-foreground, border,
 * primary, signal), never the old slate / violet / amber / white names. Tailwind remaps those so
 * they look right today, but inside Obsidian only the roles follow the user's theme.
 *
 * `BASELINE` is the allow list: files that still carry old names, with how many. A file may go
 * down (lower or delete its entry); a new file, or a file going up, fails. The shared UI files
 * (surfaces, panel, AppErrorBoundary, status-chip, icon-button) are not on it and must stay at 0.
 */
const OLD_NAME_RE = new RegExp(
  String.raw`(?<![\w-])(?:[a-z0-9[\]-]+:)*(?:bg|text|border|ring|ring-offset|fill|stroke|divide|outline|from|to|via|shadow|decoration|placeholder|caret|accent)-(?:slate|violet|amber)-\d{2,3}(?:/\d+)?(?![\w-])|(?<![\w-])(?:[a-z0-9[\]-]+:)*(?:bg|text|border|ring|ring-offset|fill|stroke|divide|outline|from|to|via|shadow|decoration|placeholder|caret|accent)-white(?:/\d+)?(?![\w-])`,
  "g",
);

const here = dirname(fileURLToPath(import.meta.url));
const srcRoot = resolve(here, "../..");

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = resolve(dir, entry.name);
    if (entry.isDirectory()) walk(path, out);
    else if (/\.(tsx?|css)$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) out.push(path);
  }
  return out;
}

function countOldNames(text: string): number {
  return text.match(OLD_NAME_RE)?.length ?? 0;
}

const MUST_BE_CLEAN = [
  "shared/ui/surfaces.tsx",
  "shared/ui/panel.tsx",
  "shared/ui/AppErrorBoundary.tsx",
  "shared/ui/primitives/status-chip.tsx",
  "shared/ui/primitives/icon-button.tsx",
];

describe("old colour names", () => {
  it("catches a slate, violet, amber or white class (probe)", () => {
    for (const probe of [
      "bg-slate-900/60",
      "hover:text-white",
      "border-white/10",
      "text-violet-200",
      "dark:bg-amber-500/10",
    ]) {
      expect(countOldNames(`<div className="${probe}" />`), probe).toBe(1);
    }
    for (const fine of ["bg-card/60", "text-foreground", "whitespace-nowrap", "text-muted-foreground", "bg-sky-500"]) {
      expect(countOldNames(`<div className="${fine}" />`), fine).toBe(0);
    }
  });

  it("keeps the shared pieces on roles only", () => {
    for (const file of MUST_BE_CLEAN) {
      expect(countOldNames(readFileSync(resolve(srcRoot, file), "utf8")), file).toBe(0);
    }
  });

  it("lets no file add old names beyond the allow list", () => {
    const baseline = JSON.parse(
      readFileSync(resolve(here, "oldColourNames.baseline.json"), "utf8"),
    ) as Record<string, number>;
    const over: string[] = [];
    for (const path of walk(srcRoot)) {
      const rel = relative(srcRoot, path).split("\\").join("/");
      const n = countOldNames(readFileSync(path, "utf8"));
      if (n > (baseline[rel] ?? 0)) over.push(`${rel}: ${n} > ${baseline[rel] ?? 0}`);
    }
    expect(over).toEqual([]);
  }, 60_000);
});
