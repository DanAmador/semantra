import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const SRC = fileURLToPath(new URL("../../", import.meta.url));
const PRIMITIVES = join(SRC, "shared/ui/primitives");

const sources = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sources(path);
    return /\.(ts|tsx)$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : [];
  });

describe("portals render into the app's scope when embedded (plugin spec §4, R5)", () => {
  it("usePortalContainer falls back to the app scope's container", () => {
    const text = readFileSync(join(PRIMITIVES, "portal-container.tsx"), "utf8");
    expect(text).toMatch(/portalContainer\(\)/);
  });

  it("every Radix Portal in the primitives takes a container from usePortalContainer", () => {
    const bare = sources(PRIMITIVES).flatMap((file) => {
      const text = readFileSync(file, "utf8");
      return [...text.matchAll(/<(\w+\.Portal)\b([^>]*)>/g)]
        .filter((match) => !match[2]!.includes("container=") || !text.includes("usePortalContainer"))
        .map((match) => `${relative(SRC, file)}: <${match[1]}>`);
    });
    expect(bare).toEqual([]);
  });

  it("no react-dom createPortal targets document.body directly", () => {
    const direct = sources(SRC).filter((file) => {
      const text = readFileSync(file, "utf8");
      if (!/from "react-dom"/.test(text) || !/createPortal\(/.test(text)) return false;
      // The target is the call's last argument, `document.body` alone: on the call's own line, or on a
      // line of its own with or without a trailing comma (multi-line calls).
      return /createPortal\([^\n]*,\s*document\.body\s*[,)]/.test(text) || /^\s*document\.body,?\s*$/m.test(text);
    });
    expect(direct.map((file) => relative(SRC, file))).toEqual([]);
  });
});
