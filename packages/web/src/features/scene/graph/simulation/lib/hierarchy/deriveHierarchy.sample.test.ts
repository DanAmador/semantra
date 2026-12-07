import { readFileSync } from "node:fs";

import { readGraphFiles } from "@semantra/core";
import { describe, expect, it } from "vitest";

import { deriveHierarchy, GRAPHIFY_HIERARCHY_CONFIG } from "./deriveHierarchy";

/** The Graphify sample read as a drop reads it: with its ready mapping (#141). */
const readAsDropped = (json: unknown) => readGraphFiles([{ name: "graph.json", json }]).result;

// The Graphify sample the app ships, parsed by the same format adapter an import uses.
const SAMPLE = readAsDropped(
  JSON.parse(
    readFileSync(
      new URL("../../../../../../../public/samples/obsidian-library-linker.graph.json", import.meta.url),
      "utf8",
    ),
  ),
).payload;

const basename = (path: string) => path.split("/").at(-1) ?? path;
const sourceFileOf = (node: (typeof SAMPLE.nodes)[number]) => String(node.properties?.source_file ?? "");

describe("deriveHierarchy on the shipped Graphify sample", () => {
  const hierarchy = deriveHierarchy(SAMPLE.nodes, SAMPLE.links, GRAPHIFY_HIERARCHY_CONFIG);

  it("has a folder:src anchor", () => {
    expect(hierarchy.anchors.get("folder:src")).toMatchObject({ kind: "folder", path: "src" });
  });

  it("gives all 393 nodes a parent, every code node included", () => {
    expect(SAMPLE.nodes).toHaveLength(393);
    for (const node of SAMPLE.nodes) {
      expect(hierarchy.parentOf.has(node.id), node.id).toBe(true);
    }
    expect(SAMPLE.nodes.filter((node) => node.type === "code").every((node) => hierarchy.parentOf.has(node.id))).toBe(
      true,
    );
  });

  it("puts the 79 file nodes under folder anchors, or under the root for top-level files", () => {
    const files = SAMPLE.nodes.filter((node) => node.label === basename(sourceFileOf(node)));
    expect(files).toHaveLength(79);
    for (const file of files) {
      const parent = hierarchy.parentOf.get(file.id)!;
      const anchor = hierarchy.anchors.get(parent);
      const topLevel = !sourceFileOf(file).includes("/");
      if (topLevel) {
        expect(parent, file.id).toBe(hierarchy.rootId);
      } else {
        expect(anchor?.kind, file.id).toBe("folder");
      }
    }
  });

  it("groups members of files that have no node (docs, concepts) under file anchors, not the root", () => {
    const fileAnchors = [...hierarchy.anchors.values()].filter((anchor) => anchor.kind === "file");
    const underFileAnchors = SAMPLE.nodes.filter(
      (node) => hierarchy.anchors.get(hierarchy.parentOf.get(node.id)!)?.kind === "file",
    );
    expect(fileAnchors.map((anchor) => anchor.id)).toContain("file:README.md");
    // About 55 loose nodes, not a flat fan of 60 around the root.
    expect(underFileAnchors.length).toBeGreaterThanOrEqual(50);
    expect(hierarchy.childrenOf.get(hierarchy.rootId)!.length).toBeLessThanOrEqual(15);
    // Every file anchor stands for a path no node is named after.
    for (const anchor of fileAnchors) {
      expect(SAMPLE.nodes.some((node) => sourceFileOf(node) === anchor.path && node.label === anchor.label)).toBe(
        false,
      );
    }
  });

  it("is between 3 and 7 levels deep", () => {
    const maxDepth = Math.max(...SAMPLE.nodes.map((node) => hierarchy.depthOf.get(node.id) ?? -1));
    expect(maxDepth).toBeGreaterThanOrEqual(3);
    expect(maxDepth).toBeLessThanOrEqual(7);
  });

  it("reaches the root from every node without a loop", () => {
    for (const node of SAMPLE.nodes) {
      const seen = new Set<string>();
      let current = node.id;
      while (current !== hierarchy.rootId) {
        expect(seen.has(current), node.id).toBe(false);
        seen.add(current);
        current = hierarchy.parentOf.get(current)!;
      }
    }
  });
});
