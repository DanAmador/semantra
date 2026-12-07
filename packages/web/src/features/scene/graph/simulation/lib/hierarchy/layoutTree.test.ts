import { readFileSync } from "node:fs";

import { readGraphFiles } from "@semantra/core";
import type { Vector3Like } from "three";
import { describe, expect, it } from "vitest";

import {
  deriveHierarchy,
  GRAPHIFY_HIERARCHY_CONFIG,
  type Hierarchy,
  type HierarchyLinkInput,
  type HierarchyNodeInput,
} from "./deriveHierarchy";
import { layoutTree, scaleTreeLayout, TREE_LAYOUT_GAP, type TreeLayout } from "./layoutTree";

/** The Graphify sample read as a drop reads it: with its ready mapping (#141). */
const readAsDropped = (json: unknown) => readGraphFiles([{ name: "graph.json", json }]).result;

const SAMPLE = readAsDropped(
  JSON.parse(
    readFileSync(
      new URL("../../../../../../../public/samples/obsidian-library-linker.graph.json", import.meta.url),
      "utf8",
    ),
  ),
).payload;

/**
 * A code-like tree of about `targetNodes` nodes: packages, modules and sub-folders of files,
 * each file containing a handful of members, some of them classes with methods. Deterministic.
 */
const syntheticCodebase = (targetNodes: number) => {
  const nodes: HierarchyNodeInput[] = [];
  const links: HierarchyLinkInput[] = [];
  for (let file = 0; nodes.length < targetNodes; file += 1) {
    const dir = `pkg${file % 3}/mod${Math.floor(file / 3) % 6}/sub${Math.floor(file / 18) % 4}`;
    const path = `${dir}/file${file}.ts`;
    const fileId = `f${file}`;
    nodes.push({ id: fileId, label: `file${file}.ts`, properties: { source_file: path } });
    const members = 3 + ((file * 7) % 10);
    for (let member = 0; member < members; member += 1) {
      const memberId = `${fileId}.m${member}`;
      nodes.push({ id: memberId, label: `member${member}`, properties: { source_file: path } });
      links.push({ source: fileId, target: memberId, type: "contains" });
      if (member % 3 === 0) {
        const methods = 2 + ((file + member) % 4);
        for (let method = 0; method < methods; method += 1) {
          const methodId = `${memberId}.x${method}`;
          nodes.push({ id: methodId, label: `method${method}`, properties: { source_file: path } });
          links.push({ source: memberId, target: methodId, type: "method" });
        }
      }
    }
    // A cross-link, which must not change the tree.
    if (file > 0) links.push({ source: fileId, target: `f${file - 1}`, type: "calls" });
  }
  return { nodes, links };
};

const NODE_RADIUS = 14;
const radiusOf = () => NODE_RADIUS;

/** Where a vertex sits: a node's target, or the point an anchor's children radiate from. */
const positionOf = (layout: TreeLayout, id: string): Vector3Like => {
  const position = layout.targets.get(id) ?? layout.anchorPositions.get(id);
  if (!position) throw new Error(`no position for ${id}`);
  return position;
};

const centreOf = (layout: TreeLayout, id: string): Vector3Like => {
  const centre = layout.centreOf.get(id);
  if (!centre) throw new Error(`no subtree sphere for ${id}`);
  return centre;
};

const distance = (a: Vector3Like, b: Vector3Like) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

// Both read with Graphify's conventions, as a Graphify import's Blueprint says (#119).
const sampleHierarchy = () => deriveHierarchy(SAMPLE.nodes, SAMPLE.links, GRAPHIFY_HIERARCHY_CONFIG);
const synthetic = (count: number) => {
  const { nodes, links } = syntheticCodebase(count);
  return { nodes, hierarchy: deriveHierarchy(nodes, links, GRAPHIFY_HIERARCHY_CONFIG) };
};

/**
 * Whether `near`'s whole sphere lies inside the ball around the root that `far` leaves empty: every
 * vertex of a subtree is farther from the root than the subtree's own vertex, so nothing of `far`
 * comes nearer the root than its vertex less one node's room (#207).
 */
const insideTheBallLeftFree = (hierarchy: Hierarchy, layout: TreeLayout, near: string, far: string) => {
  const root = positionOf(layout, hierarchy.rootId);
  const nearReach = distance(centreOf(layout, near), root) + layout.subtreeRadius.get(near)!;
  return nearReach <= (distance(positionOf(layout, far), root) - NODE_RADIUS - TREE_LAYOUT_GAP / 2) * 1.0001;
};

/**
 * Every pair of siblings whose subtree spheres overlap by more than 1%. The root's near children
 * are the one exception: they may sit inside a far child's sphere, in the ball it leaves empty.
 */
const overlappingSiblings = (hierarchy: Hierarchy, layout: TreeLayout) => {
  const overlaps: string[] = [];
  for (const [parent, children] of hierarchy.childrenOf) {
    for (let i = 0; i < children.length; i += 1) {
      for (let j = i + 1; j < children.length; j += 1) {
        const a = children[i];
        const b = children[j];
        const gap = distance(centreOf(layout, a), centreOf(layout, b));
        const reach = layout.subtreeRadius.get(a)! + layout.subtreeRadius.get(b)!;
        if (gap >= reach * 0.99) continue;
        if (
          parent === hierarchy.rootId &&
          (insideTheBallLeftFree(hierarchy, layout, a, b) || insideTheBallLeftFree(hierarchy, layout, b, a))
        ) {
          continue;
        }
        overlaps.push(`${a}|${b} ${gap.toFixed(1)} < ${reach.toFixed(1)}`);
      }
    }
  }
  return overlaps;
};

/** Every pair of nodes closer than their two radii plus the gap (0.1% tolerance). */
const crowdedNodes = (layout: TreeLayout, radius: (id: string) => number, gap = TREE_LAYOUT_GAP) => {
  const crowded: string[] = [];
  const targets = [...layout.targets];
  for (let i = 0; i < targets.length; i += 1) {
    for (let j = i + 1; j < targets.length; j += 1) {
      const [a, at] = targets[i];
      const [b, bt] = targets[j];
      const room = radius(a) + radius(b) + gap;
      if (distance(at, bt) < room * 0.999) crowded.push(`${a}|${b} ${distance(at, bt).toFixed(1)} < ${room.toFixed(1)}`);
    }
  }
  return crowded;
};

/** A root holding one large folder and a few loose files: the shape of most repositories. */
const repository = () => {
  const nodes: HierarchyNodeInput[] = [];
  for (let file = 0; file < 40; file += 1) {
    const path = `src/mod${file % 5}/file${file}.ts`;
    nodes.push({ id: `f${file}`, label: `file${file}.ts`, properties: { source_file: path } });
    for (let member = 0; member < 4; member += 1) {
      nodes.push({ id: `f${file}.m${member}`, label: `member${member}`, properties: { source_file: path } });
    }
  }
  const loose = ["README.md", "package.json", "LICENSE"];
  for (const name of loose) nodes.push({ id: name, label: name, properties: { source_file: name } });
  return { nodes, loose, hierarchy: deriveHierarchy(nodes, [], GRAPHIFY_HIERARCHY_CONFIG) };
};

/** Every vertex no farther from the root than its parent. */
const inwardChildren = (hierarchy: Hierarchy, layout: TreeLayout) => {
  const root = positionOf(layout, hierarchy.rootId);
  const inward: string[] = [];
  for (const [child, parent] of hierarchy.parentOf) {
    const childReach = distance(positionOf(layout, child), root);
    const parentReach = distance(positionOf(layout, parent), root);
    if (!(childReach > parentReach)) inward.push(`${child} (${childReach}) <= ${parent} (${parentReach})`);
  }
  return inward;
};

const extent = (hierarchy: Hierarchy, layout: TreeLayout) => {
  const root = positionOf(layout, hierarchy.rootId);
  let max = 0;
  for (const target of layout.targets.values()) max = Math.max(max, distance(target, root));
  return max;
};

describe("layoutTree", () => {
  it("places every node at a finite target and sizes every node and anchor", () => {
    const hierarchy = sampleHierarchy();
    const layout = layoutTree(hierarchy, radiusOf);

    expect(layout.targets.size).toBe(SAMPLE.nodes.length);
    for (const node of SAMPLE.nodes) {
      const target = layout.targets.get(node.id)!;
      expect(Number.isFinite(target.x) && Number.isFinite(target.y) && Number.isFinite(target.z), node.id).toBe(true);
      expect(layout.subtreeRadius.get(node.id)).toBeGreaterThan(0);
    }
    for (const anchorId of hierarchy.anchors.keys()) {
      expect(layout.anchorPositions.has(anchorId), anchorId).toBe(true);
      expect(layout.centreOf.has(anchorId), anchorId).toBe(true);
      expect(layout.subtreeRadius.get(anchorId)).toBeGreaterThan(0);
    }
  });

  it("is deterministic, whatever order the graph arrived in", () => {
    const first = layoutTree(sampleHierarchy(), radiusOf);
    const shuffled = layoutTree(
      deriveHierarchy([...SAMPLE.nodes].reverse(), [...SAMPLE.links].reverse(), GRAPHIFY_HIERARCHY_CONFIG),
      radiusOf,
    );
    const sorted = <T>(map: Map<string, T>) => [...map.entries()].sort(([a], [b]) => (a < b ? -1 : 1));

    expect(sorted(shuffled.targets)).toEqual(sorted(first.targets));
    expect(sorted(shuffled.subtreeRadius)).toEqual(sorted(first.subtreeRadius));
    expect(sorted(shuffled.centreOf)).toEqual(sorted(first.centreOf));
    expect(sorted(shuffled.anchorPositions)).toEqual(sorted(first.anchorPositions));
  });

  it("keeps sibling subtree spheres apart (1% tolerance)", () => {
    const sample = sampleHierarchy();
    expect(overlappingSiblings(sample, layoutTree(sample, radiusOf))).toEqual([]);

    const { hierarchy } = synthetic(1500);
    expect(overlappingSiblings(hierarchy, layoutTree(hierarchy, radiusOf))).toEqual([]);
  });

  it("keeps every pair of nodes apart by their radii and the gap, near children of the root included", () => {
    const sample = sampleHierarchy();
    expect(crowdedNodes(layoutTree(sample, radiusOf), radiusOf)).toEqual([]);

    // Nodes of different sizes, as the dots are: each keeps its own room.
    const bySize = (id: string) => 3 + (id.length % 5);
    expect(crowdedNodes(layoutTree(sample, bySize), bySize)).toEqual([]);

    const { hierarchy } = synthetic(1500);
    expect(crowdedNodes(layoutTree(hierarchy, radiusOf), radiusOf)).toEqual([]);
  });

  it("packs a root's loose files close around it, beside its large folder and not a level away (#207)", () => {
    const { hierarchy, loose, nodes } = repository();
    const layout = layoutTree(hierarchy, radiusOf);
    const root = positionOf(layout, hierarchy.rootId);
    const folder = "folder:src";
    const looseReach = Math.max(
      ...loose.map((id) => distance(centreOf(layout, id), root) + layout.subtreeRadius.get(id)!),
    );

    // The loose files sit nearer the root than the folder's own vertex, inside the ball it leaves free.
    expect(looseReach).toBeLessThan(distance(positionOf(layout, folder), root));
    for (const id of loose) expect(insideTheBallLeftFree(hierarchy, layout, id, folder), id).toBe(true);
    // On one shared sphere they had to clear the folder's whole sphere: at least its radius away
    // from its centre. Now they are well inside it.
    for (const id of loose) {
      expect(distance(positionOf(layout, id), centreOf(layout, folder)), id).toBeLessThan(
        layout.subtreeRadius.get(folder)! * 0.75,
      );
    }
    // And the tree is no larger than the folder alone needs.
    expect(layout.subtreeRadius.get(hierarchy.rootId)!).toBeLessThanOrEqual(layout.subtreeRadius.get(folder)! * 1.0001);
    expect(overlappingSiblings(hierarchy, layout)).toEqual([]);
    expect(crowdedNodes(layout, radiusOf)).toEqual([]);
    expect(inwardChildren(hierarchy, layout)).toEqual([]);
    expect(layout.targets.size).toBe(nodes.length);
  });

  it("takes the split only where the box around the nodes comes out smaller, by 3% or more", () => {
    // Repository-like trees of many shapes: a few top folders of unlike size, nested, and loose
    // root files. A smaller sphere around the root's children is not always a smaller tree: on
    // shapes like these it made the box larger as often as not, by up to a fifth.
    let seed = 7;
    const random = () => {
      seed = (seed * 1664525 + 1013904223) % 4294967296;
      return seed / 4294967296;
    };
    const span = (layout: TreeLayout) => {
      const targets = [...layout.targets.values()];
      return Math.max(
        ...(["x", "y", "z"] as const).map(
          (axis) => Math.max(...targets.map((target) => target[axis])) - Math.min(...targets.map((target) => target[axis])),
        ),
      );
    };
    let split = 0;
    for (let tree = 0; tree < 80; tree += 1) {
      const nodes: HierarchyNodeInput[] = [];
      const folders = 1 + Math.floor(random() * 5);
      for (let folder = 0; folder < folders; folder += 1) {
        const files = 1 + Math.floor(random() * (folder === 0 ? 30 : 8));
        for (let file = 0; file < files; file += 1) {
          const path = `top${folder}/sub${file % 4}/file${file}.ts`;
          nodes.push({ id: path, label: `file${file}.ts`, properties: { source_file: path } });
          const members = Math.floor(random() * 6);
          for (let member = 0; member < members; member += 1) {
            nodes.push({ id: `${path}#${member}`, label: `m${member}`, properties: { source_file: path } });
          }
        }
      }
      const loose = Math.floor(random() * 14);
      for (let file = 0; file < loose; file += 1) {
        nodes.push({ id: `loose${file}.md`, label: `loose${file}.md`, properties: { source_file: `loose${file}.md` } });
      }
      const hierarchy = deriveHierarchy(nodes, [], GRAPHIFY_HIERARCHY_CONFIG);
      const layout = layoutTree(hierarchy, radiusOf);
      const shared = layoutTree(hierarchy, radiusOf, { rootNearShell: false });
      const ratio = span(layout) / span(shared);

      expect(ratio, `tree ${tree}`).toBeLessThanOrEqual(1 + 1e-9);
      if (ratio < 1 - 1e-9) {
        split += 1;
        expect(ratio, `tree ${tree}`).toBeLessThan(0.97 + 1e-9);
      }
      expect(layout.subtreeRadius.get(hierarchy.rootId)!, `tree ${tree}`).toBeLessThanOrEqual(
        shared.subtreeRadius.get(hierarchy.rootId)! * (1 + 1e-9),
      );
      expect(crowdedNodes(layout, radiusOf), `tree ${tree}`).toEqual([]);
    }
    // The rule does run on these shapes, and does not run on all of them.
    expect(split).toBeGreaterThan(5);
    expect(split).toBeLessThan(80);
  });

  it("does not try a split between children of no size (no gap, nothing to draw)", () => {
    // Two thousand anchors-only children with `gap: 0` have radius 0: no child is "twice smaller"
    // than another. Counting each as a drop made the root's packing quadratic (over a second).
    const nodes: HierarchyNodeInput[] = [];
    for (let index = 0; index < 2000; index += 1) nodes.push({ id: `n${index}`, label: `n${index}`, properties: {} });
    const hierarchy = deriveHierarchy(nodes, []);
    const started = performance.now();
    const layout = layoutTree(hierarchy, () => 0, { gap: 0 });
    expect(performance.now() - started).toBeLessThan(250);
    expect(layout.targets.size).toBe(2000);
  });

  it("keeps a root's children on one shared sphere when they are of like size", () => {
    // Six folders of the same shape: no child is half the size of the one before it.
    const nodes: HierarchyNodeInput[] = [];
    for (let file = 0; file < 36; file += 1) {
      nodes.push({ id: `f${file}`, label: `file${file}.ts`, properties: { source_file: `pkg${file % 6}/file${file}.ts` } });
    }
    const hierarchy = deriveHierarchy(nodes, [], GRAPHIFY_HIERARCHY_CONFIG);
    const layout = layoutTree(hierarchy, radiusOf);
    const root = positionOf(layout, hierarchy.rootId);
    const reaches = hierarchy.childrenOf.get(hierarchy.rootId)!.map((id) => distance(centreOf(layout, id), root));

    expect(reaches).toHaveLength(6);
    for (const reach of reaches) expect(reach).toBeCloseTo(reaches[0], 6);
  });

  it("scales a tree about the origin, as the same lengths times the factor would lay it out", () => {
    const hierarchy = sampleHierarchy();
    const scaled = layoutTree(hierarchy, radiusOf, { gap: 12, minEdge: 50 });
    scaleTreeLayout(scaled, 1.5);
    const direct = layoutTree(hierarchy, () => NODE_RADIUS * 1.5, { gap: 18, minEdge: 75 });

    // The layout's searches stop within fixed tolerances, so the two agree to a thousandth of a unit.
    for (const [id, target] of direct.targets) expect(distance(scaled.targets.get(id)!, target), id).toBeLessThan(1e-3);
    for (const [id, radius] of direct.subtreeRadius) expect(scaled.subtreeRadius.get(id)).toBeCloseTo(radius, 3);
  });

  it("puts every child farther from the root than its parent, so the tree radiates outward", () => {
    const sample = sampleHierarchy();
    expect(inwardChildren(sample, layoutTree(sample, radiusOf))).toEqual([]);

    const { hierarchy } = synthetic(1500);
    expect(inwardChildren(hierarchy, layoutTree(hierarchy, radiusOf))).toEqual([]);
  });

  it("keeps each vertex, and its children's spheres, inside its own subtree sphere", () => {
    for (const { nodes, hierarchy } of [{ nodes: SAMPLE.nodes, hierarchy: sampleHierarchy() }, synthetic(1500)]) {
      const layout = layoutTree(hierarchy, radiusOf);
      for (const [child, parent] of hierarchy.parentOf) {
        const reach = distance(centreOf(layout, child), centreOf(layout, parent)) + layout.subtreeRadius.get(child)!;
        expect(reach, child).toBeLessThanOrEqual(layout.subtreeRadius.get(parent)! * 1.0001);
      }
      for (const node of nodes) {
        const reach = distance(positionOf(layout, node.id), centreOf(layout, node.id)) + NODE_RADIUS;
        expect(reach, node.id).toBeLessThanOrEqual(layout.subtreeRadius.get(node.id)! * 1.0001);
      }
    }
  });

  it("is compact: the shipped sample fits in a 4,000-unit span", () => {
    const hierarchy = sampleHierarchy();
    const layout = layoutTree(hierarchy, radiusOf);
    let max = 0;
    const targets = [...layout.targets.values()];
    for (const a of targets) for (const b of targets) max = Math.max(max, distance(a, b));
    expect(max).toBeLessThan(4000);
  });

  it("grows the tree's radius sub-linearly with the node count", () => {
    const small = synthetic(600);
    const large = synthetic(4800);
    const nodeRatio = large.nodes.length / small.nodes.length;
    const radiusRatio =
      extent(large.hierarchy, layoutTree(large.hierarchy, radiusOf)) /
      extent(small.hierarchy, layoutTree(small.hierarchy, radiusOf));

    expect(nodeRatio).toBeGreaterThan(7);
    // Radius grows like count^k: sqrt scaling gives k near 0.5, a linear layout k = 1.
    expect(Math.log(radiusRatio) / Math.log(nodeRatio)).toBeLessThan(0.6);
  });

  it("lays out 5,000 nodes in under 50 ms", () => {
    const { nodes, hierarchy } = synthetic(5000);
    expect(nodes.length).toBeGreaterThanOrEqual(5000);
    layoutTree(hierarchy, radiusOf);
    let best = Number.POSITIVE_INFINITY;
    for (let run = 0; run < 3; run += 1) {
      const started = performance.now();
      layoutTree(hierarchy, radiusOf);
      best = Math.min(best, performance.now() - started);
    }
    expect(best).toBeLessThan(50);
  });

  it("lays out 5,000 nodes in under 50 ms where the root's split runs: one large folder and loose files", () => {
    // The three equal packages above never try a split. Here the root holds the whole code tree
    // in one folder plus 40 loose files, so each split tried places the tree once more.
    const code = syntheticCodebase(4960);
    const nodes: HierarchyNodeInput[] = code.nodes.map((node) => ({
      ...node,
      properties: { source_file: `src/${String(node.properties?.source_file)}` },
    }));
    for (let file = 0; file < 40; file += 1) {
      nodes.push({ id: `loose${file}`, label: `loose${file}.md`, properties: { source_file: `loose${file}.md` } });
    }
    const hierarchy = deriveHierarchy(nodes, code.links, GRAPHIFY_HIERARCHY_CONFIG);
    const layout = layoutTree(hierarchy, radiusOf);
    // The split is taken: the loose files sit inside the ball the folder leaves free.
    expect(insideTheBallLeftFree(hierarchy, layout, "loose0", "folder:src")).toBe(true);
    let best = Number.POSITIVE_INFINITY;
    for (let run = 0; run < 3; run += 1) {
      const started = performance.now();
      layoutTree(hierarchy, radiusOf);
      best = Math.min(best, performance.now() - started);
    }
    expect(nodes.length).toBeGreaterThanOrEqual(5000);
    expect(best).toBeLessThan(50);
  });

  it("centres the node targets on the origin, so the origin pull does not fight the tree", () => {
    const layout = layoutTree(sampleHierarchy(), radiusOf);
    const sum = { x: 0, y: 0, z: 0 };
    for (const target of layout.targets.values()) {
      sum.x += target.x;
      sum.y += target.y;
      sum.z += target.z;
    }
    const count = layout.targets.size;
    expect(Math.hypot(sum.x / count, sum.y / count, sum.z / count)).toBeLessThan(1e-6);
  });

  it("lays out a lone root and a single chain without dividing by zero", () => {
    const empty = layoutTree(deriveHierarchy([], []), radiusOf);
    expect(empty.targets.size).toBe(0);

    const chain = deriveHierarchy(
      ["a", "b", "c"].map((id) => ({ id })),
      [
        { source: "a", target: "b" },
        { source: "b", target: "c" },
      ],
    );
    const layout = layoutTree(chain, radiusOf);
    for (const target of layout.targets.values()) {
      expect(Number.isFinite(target.x + target.y + target.z)).toBe(true);
    }
    expect(inwardChildren(chain, layout)).toEqual([]);
  });
});
