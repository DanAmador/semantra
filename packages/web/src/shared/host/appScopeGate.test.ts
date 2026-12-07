import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const SRC = fileURLToPath(new URL("../../", import.meta.url));
const SCOPED = new Set(["keydown", "keyup", "wheel", "gesturestart", "gesturechange", "gestureend", "dragenter", "dragover", "dragleave", "drop"]);

const sources = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === "__fixtures__" ? [] : sources(path);
    return /\.(ts|tsx)$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : [];
  });

/**
 * Each `window`/`document` `addEventListener` whose type is a scoped literal, or a variable in a file
 * that names a scoped type (`for (const type of types) document.addEventListener(type, prevent)`),
 * must hand over a listener made by `inAppScope`: inline, or a name bound to `inAppScope(` in the file.
 * A hook that listens on a `target` it defaults to `window` (useKeyboardShortcut) is held to the same rule.
 */
const unscopedListeners = (file: string): string[] => {
  const text = readFileSync(file, "utf8");
  const namesScoped = [...SCOPED].some((type) => text.includes(`"${type}"`) || text.includes(`'${type}'`));
  const found: string[] = [];
  for (const match of text.matchAll(/(?:window|document|target)\.addEventListener\(\s*([^,]+?)\s*,\s*([^,)]+)/g)) {
    const typeArg = match[1]!.trim();
    const literal = /^["'](\w+)["']$/.exec(typeArg)?.[1];
    if (literal ? !SCOPED.has(literal) : !namesScoped) continue;
    const listener = match[2]!.trim();
    const scoped =
      listener.startsWith("inAppScope(") ||
      new RegExp(`\\b${listener.replace(/[^\w$]/g, "")}\\s*=\\s*inAppScope\\(`).test(text);
    if (!scoped) found.push(`${relative(SRC, file)}: ${typeArg} -> ${listener}`);
  }
  return found;
};

describe("every window or document listener for keys, zoom or drops is scoped (plugin spec §5)", () => {
  it("is made with inAppScope, listener by listener", () => {
    const unscoped = sources(SRC)
      .filter((file) => !file.endsWith(join("shared", "host", "appScope.ts")))
      .flatMap(unscopedListeners);
    expect(unscoped).toEqual([]);
  });
});
