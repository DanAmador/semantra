// Runs from source, before the core build: `cd packages/web && npx vitest run --root ../core test`.
// eslint-disable-next-line import/no-unresolved -- packages/web runs these tests and has vitest
import { describe, expect, it } from "vitest";

import { createBrainCore } from "../../src/brain/core";
import { PAINT_ATTRIBUTE_KEYS } from "../../src/brain/core/attributeTaxonomy";
import type { SemanticLinkAttributes, SemanticNodeAttributes } from "../../src/semanticBrain.types";

type Node = SemanticNodeAttributes & Record<string, unknown>;

const FOLD_KEYS = ["foldedInto", "foldMemberCount", "foldGroupId", "foldRung"] as const;

const brainOf = () => {
  const brain = createBrainCore<Node, SemanticLinkAttributes>();
  for (const id of ["hub", "a", "b"]) brain.mutate.addNode(id, { id, label: id, type: "Thing", active: true } as Node);
  return brain;
};

describe("a Group folded into its hub is paint (#044)", () => {
  it.each(FOLD_KEYS)("%s is a paint key", (key) => {
    expect(PAINT_ATTRIBUTE_KEYS.has(key)).toBe(true);
  });

  it.each(FOLD_KEYS)("updateNodeAttribute of %s does not bump topologyVersion", (key) => {
    const brain = brainOf();
    const topology = brain.topologyVersion;
    const version = brain.version;
    brain.mutate.updateNodeAttribute("a", key, 1);
    expect(brain.topologyVersion).toBe(topology);
    expect(brain.version).toBe(version + 1);
  });

  it.each(FOLD_KEYS)("updateEachNode over %s does not bump topologyVersion", (key) => {
    const brain = brainOf();
    const topology = brain.topologyVersion;
    brain.mutate.updateEachNode((_id, attrs) => ({ ...attrs, [key]: 1 }), { attributes: [key] });
    expect(brain.topologyVersion).toBe(topology);
  });

  it("updateNode with all four at once does not bump topologyVersion, but a structural key beside them does", () => {
    const brain = brainOf();
    const topology = brain.topologyVersion;
    brain.mutate.updateNode("a", { foldedInto: "hub", foldMemberCount: 2, foldGroupId: "g", foldRung: 0 });
    expect(brain.topologyVersion).toBe(topology);
    brain.mutate.updateNode("a", { foldRung: 1, label: "renamed" });
    expect(brain.topologyVersion).toBe(topology + 1);
  });
});
