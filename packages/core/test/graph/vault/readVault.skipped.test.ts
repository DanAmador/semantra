// eslint-disable-next-line import/no-unresolved -- packages/web runs these tests and has vitest
import { describe, expect, it, vi } from "vitest";

import type { VaultFile } from "../../../src/graph/vault/vaultBundle";

// parseNote is total on any string, so an unreadable note is simulated: the one the real
// parser cannot be made to throw on is made to throw here, to pin what readVault does about it.
vi.mock("../../../src/graph/vault/noteFields", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../../src/graph/vault/noteFields")>();
  return {
    ...real,
    parseNote: (path: string, text: string) => {
      if (path === "broken.md") throw new Error("unreadable");
      return real.parseNote(path, text);
    },
  };
});

const { readVault } = await import("../../../src/graph/vault/readVault");

const file = (path: string, text: string): VaultFile => ({ path, text, modified: 1, size: text.length });

describe("readVault, on a note it cannot read", () => {
  const bundle = readVault("v", [file("a.md", "# A\n\nSee [[broken]] and [[b]]."), file("broken.md", "x"), file("dir/b.md", "# B")]);

  it("names it in skipped and leaves it out of the note count", () => {
    expect(bundle.vault).toMatchObject({ notes: 2, skipped: ["broken.md"] });
  });

  it("makes no node for it and no link to it, so no link dangles", () => {
    const ids = new Set(bundle.nodes.map((node) => node.path));
    expect(ids.has("broken.md")).toBe(false);
    expect(bundle.links.some((link) => link.target === "broken.md")).toBe(false);
    expect(bundle.links.every((link) => ids.has(link.source) && ids.has(link.target))).toBe(true);
    expect(bundle.links).toContainEqual({ source: "a.md", target: "dir/b.md", relation: "links_to" });
  });
});
