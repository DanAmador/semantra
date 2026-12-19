// eslint-disable-next-line import/no-unresolved -- packages/web runs these tests and has vitest
import { describe, expect, it } from "vitest";

import { readFileSync } from "node:fs";

const read = (path: string) => JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8")) as Record<string, unknown>;
// The release's manifest is the plugin's public/manifest.json (the esbuild step copies it); the repo root's is the one the store reads.
const MANIFESTS = { "open/manifest.json": "../../../manifest.json", "public/manifest.json": "../public/manifest.json" };

describe("the store's manifest rules (ticket 105)", () => {
  it("the two manifests are the same file in content", () => {
    expect(read(MANIFESTS["open/manifest.json"])).toEqual(read(MANIFESTS["public/manifest.json"]));
  });

  for (const [name, path] of Object.entries(MANIFESTS)) {
    describe(name, () => {
      const manifest = read(path);
      const description = manifest.description as string;

      it("has an id without 'obsidian', a name and a real minAppVersion, and is desktop only", () => {
        expect(manifest.id).toMatch(/^[a-z0-9-]+$/);
        expect(String(manifest.id).toLowerCase()).not.toContain("obsidian");
        expect(manifest.name).toBe("Semantra");
        expect(manifest.minAppVersion).toMatch(/^\d+\.\d+\.\d+$/);
        expect(manifest.isDesktopOnly).toBe(true);
      });

      it("has a description under 250 characters that ends in a period", () => {
        expect(description.length).toBeLessThan(250);
        expect(description.endsWith(".")).toBe(true);
      });

      it("says nothing of Pro, sign-in or the platform, and has no em dash", () => {
        expect(description).not.toMatch(/\bpro\b|sign[- ]?in|log[- ]?in|account|platform|cloud|\u2014/i);
      });
    });
  }
});
