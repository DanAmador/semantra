// eslint-disable-next-line import/no-unresolved -- packages/web runs these tests and has vitest
import { describe, expect, it } from "vitest";

import { readCanvas } from "../../../src/graph/vault/readCanvas";
import { readVault } from "../../../src/graph/vault/readVault";

import { loadVaultFixture } from "./loadVaultFixture";

describe("readCanvas (plugin spec §12)", () => {
  const files = loadVaultFixture("canvas");
  const board = files.find((entry) => entry.path === "board.canvas")!;

  it("makes the canvas a node, a file card the note itself, and the other cards nodes of their own", () => {
    const read = readCanvas(board, new Set(["notes/Alpha.md", "notes/Beta.md"]));
    expect(read.node).toMatchObject({ path: "board.canvas", label: "board", kind: "canvas", group: "" });
    expect(read.cards.map((card) => [card.path, card.kind, card.label])).toEqual([
      ["board.canvas#n2", "canvas_text", "An idea"],
      ["board.canvas#n3", "canvas_web", "example.com/page"],
      ["board.canvas#n4", "canvas_group", "Cluster"],
    ]);
    expect(read.links).toEqual([
      { source: "board.canvas", target: "notes/Alpha.md", relation: "on_canvas" },
      { source: "board.canvas", target: "board.canvas#n2", relation: "on_canvas" },
      { source: "board.canvas", target: "board.canvas#n3", relation: "on_canvas" },
      { source: "board.canvas", target: "board.canvas#n4", relation: "on_canvas" },
      { source: "notes/Alpha.md", target: "board.canvas#n2", relation: "canvas_edge", label: "inspires" },
      { source: "board.canvas#n2", target: "board.canvas#n3", relation: "canvas_edge" },
    ]);
  });

  it("throws on a canvas that is not JSON, which the producers name as skipped", () => {
    expect(() => readCanvas({ ...board, text: "{" }, new Set())).toThrow();
    const bundle = readVault("V", [...files.filter((entry) => entry.path !== "board.canvas"), { ...board, text: "{" }]);
    expect(bundle.vault.skipped).toEqual(["board.canvas"]);
  });

  it("puts a canvas in its folder's Hierarchy and does not count it as a note", () => {
    const bundle = readVault("V", files);
    expect(bundle.vault.notes).toBe(2);
    expect(bundle.nodes.some((node) => node.path === "board.canvas" && node.kind === "canvas")).toBe(true);
  });
});
