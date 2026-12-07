import { describe, expect, it } from "vitest";

import { BUILT_IN_PRESETS, DEFAULT_SIMULATION_PRESET_ID, resolvePresetForceSpecs } from "./presets";

import { TREE_LAYOUT_GAP } from "@/features/scene/graph/simulation/lib/hierarchy/layoutTree";
import { treeNodeRoom } from "@/features/scene/graph/simulation/lib/hierarchy/treeFrameLayout";
import { CROSS_LINK_SHARE } from "@/features/scene/graph/simulation/lib/linkWeights";
import { collideRadiusOf } from "@/features/scene/graph/simulation/worker/workerRegistry";
import { NODE_SALIENCE_SCALE_BOOST, nodeDotRadius } from "@/features/scene/graph/view/Graph/Nodes/nodeConstants";

const presetById = (id: string) => {
  const preset = BUILT_IN_PRESETS.find((candidate) => candidate.id === id);
  if (!preset) throw new Error(`missing preset ${id}`);
  return preset;
};

describe("built-in physics presets", () => {
  it("the default preset carries a weak, bounded many-body charge so expansions spread out", () => {
    const specs = resolvePresetForceSpecs(presetById(DEFAULT_SIMULATION_PRESET_ID), null, 3);
    const charge = specs.find((spec) => spec.id === "charge");

    expect(charge?.enabled).toBe(true);
    const params = charge!.params as Record<string, number>;
    // Weak: a nudge between siblings, not a layout-dominating repulsion.
    expect(params.strength).toBeLessThanOrEqual(-30);
    expect(params.strength).toBeGreaterThanOrEqual(-60);
    // Bounded: only near neighbours interact (about one link length).
    expect(params.distanceMax).toBeGreaterThanOrEqual(250);
    expect(params.distanceMax).toBeLessThanOrEqual(320);
    expect(params.theta).toBe(0.9);
    // Scenes of up to 2,000 nodes only (inclusive): the worker skips the
    // charge in any larger scene.
    expect(params.maxNodes).toBe(2000);
  });

  it("offers a Tree preset that anchors nodes to their tree targets", () => {
    const tree = presetById("tree");
    expect(tree).toMatchObject({ label: "Tree", layoutMode: "tree", iconKey: "tree" });
    // Plain words, no em dash (the tooltip reads "Tree. <description>").
    expect(tree.description).toBe(
      "Lays the graph out as a tree: folders, then files, then their members. Works on any graph.",
    );

    const specs = resolvePresetForceSpecs(tree, null, 3);
    const byId = (id: string) => specs.find((spec) => spec.id === id)!;
    // x/y/z pull every node to its tree target: the anchor knob, 1 a fixed tree and 0 leaving
    // nodes where they settle.
    for (const axis of ["x", "y", "z"]) {
      expect(byId(axis).enabled, axis).toBe(true);
      expect((byId(axis).params as { strength: number }).strength, axis).toBe(0.3);
    }
    expect(byId("link").enabled).toBe(true);
    expect(byId("collide").enabled).toBe(true);
    expect(byId("charge").enabled).toBe(false);
    expect(byId("radial").enabled).toBe(false);
    // Per-link strength (#116): tree and containment links pull at the full strength, 1, at
    // the tree's own lengths; cross-links at CROSS_LINK_SHARE of it lean on the tree without
    // pulling it apart (worker/treeModeSettle.test.ts measures it on the Graphify sample).
    const link = byId("link").params as { strength: number; distance: number };
    expect(link.strength).toBe(1);
    expect(link.strength * CROSS_LINK_SHARE).toBeCloseTo(0.15);
    // The link's rest length is the tree's shortest edge, and the collide radius the least room a
    // node keeps. Both are sized to the dot a node draws (#207).
    expect(link.distance).toBe(30);
    const collide = byId("collide").params as { radiusBase: number; dotFloor?: number };
    expect(collide.radiusBase).toBe(9);
    // A large dot keeps the room of its own size at its most boosted (the salience boost).
    expect(collide.dotFloor).toBe(1 + NODE_SALIENCE_SCALE_BOOST);
    // Collide never asks for more than the tree gives a node, whatever its link count, or
    // physics would push the tree apart: the tree gives the dot plus half the gap.
    for (const links of [0, 1, 2, 3, 5, 8, 13, 40, 1000]) {
      const treeRoom = treeNodeRoom(links, { nodeRadius: collide.radiusBase, minEdge: link.distance }) + TREE_LAYOUT_GAP / 2;
      expect(collideRadiusOf(collide, 1, links), `${links} links`).toBeLessThanOrEqual(treeRoom);
    }
    // And two of the largest dots, boosted, clear each other at their collide radii.
    const largestDot = nodeDotRadius(1000) * (1 + NODE_SALIENCE_SCALE_BOOST);
    expect(2 * collideRadiusOf(collide, 1, 1000)).toBeGreaterThanOrEqual(2 * largestDot);
  });

  it("no other preset sets a dot floor: their collide radii are as they were", () => {
    for (const preset of BUILT_IN_PRESETS.filter((candidate) => candidate.id !== "tree")) {
      const collide = resolvePresetForceSpecs(preset, null, 3).find((spec) => spec.id === "collide")!.params as {
        radiusBase: number;
        dotFloor?: number;
      };
      expect(collide.dotFloor, preset.id).toBeUndefined();
      expect(collideRadiusOf(collide, 1, 1000), preset.id).toBe(collide.radiusBase);
    }
  });

  it("offers a Real places preset that pulls each node back to its own place", () => {
    const placed = presetById("placed");
    expect(placed).toMatchObject({ label: "Real places", layoutMode: "placed", iconKey: "placed" });
    const specs = resolvePresetForceSpecs(placed, null, 3);
    const spec = (id: string) => specs.find((entry) => entry.id === id);
    // x/y/z are the soft pins. Overlaps are spread in the targets, so no collide fights them.
    for (const axis of ["x", "y", "z"]) expect(spec(axis)?.enabled, axis).toBe(true);
    expect(spec("collide")?.enabled).toBe(false);
    expect(spec("charge")?.enabled).toBe(false);
    expect(spec("link")?.enabled).toBe(false);
    expect(spec("radial")?.enabled).toBe(false);
  });

  it("every other preset keeps generic charge disabled", () => {
    for (const preset of BUILT_IN_PRESETS) {
      if (preset.id === DEFAULT_SIMULATION_PRESET_ID) continue;
      const charge = preset.contribution.patches?.find((patch) => patch.id === "charge");
      expect(charge?.enabled, preset.id).toBe(false);
    }
  });

  it("marks only the Draft sandbox as a dev-mode preset (#110)", () => {
    expect(BUILT_IN_PRESETS.filter((preset) => preset.devOnly).map((preset) => preset.id)).toEqual(["draft"]);
  });
});
