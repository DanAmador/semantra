import { readFileSync } from "node:fs";

import { readGraphFiles } from "@semantra/core";
import { describe, expect, it } from "vitest";

import { buildOutlineTerritories } from "./outlineTerritories";

import type { GroupingKey } from "@/entities/query/model/grouping";
import {
  computeGroupingMembership,
  type GroupingGraphInput,
  type GroupingNodeInput,
} from "@/features/scene/derivation/groupings/groupingMembership";

/** The Graphify sample read as a drop reads it: with its ready mapping (#141). */
const readAsDropped = (json: unknown) => readGraphFiles([{ name: "graph.json", json }]).result;

const SAMPLE: GroupingGraphInput = readAsDropped(
  JSON.parse(
    readFileSync(new URL("../../../../../../../public/samples/obsidian-library-linker.graph.json", import.meta.url), "utf8"),
  ),
).payload;

const folder: GroupingKey = { kind: "folder" };
const community: GroupingKey = { kind: "field", field: "community" };

const node = (id: string, properties: Record<string, unknown>): GroupingNodeInput => ({ id, label: id, properties });

describe("buildOutlineTerritories: a flat Grouping", () => {
  const input: GroupingGraphInput = {
    nodes: [
      ...["a1", "a2", "a3", "a4"].map((id) => node(id, { community: "alpha" })),
      ...["b1", "b2", "b3"].map((id) => node(id, { community: "beta" })),
      node("loner", {}),
    ],
    links: [],
  };
  const territories = buildOutlineTerritories(computeGroupingMembership(input, [community]));

  it("draws one region per Group, largest first, each its own hue family", () => {
    expect(territories.regions.map((region) => region.name)).toEqual(["alpha", "beta"]);
    expect(territories.regions.map((region) => region.memberIds.length)).toEqual([4, 3]);
    expect(territories.families.map((family) => family.name)).toEqual(["alpha", "beta"]);
    expect(territories.regions.map((region) => region.family)).toEqual([0, 1]);
    expect(territories.regions.every((region) => region.shade === 0)).toBe(true);
    expect(territories.nested).toBe(false);
  });

  it("maps every grouped node to its region and leaves the rest out", () => {
    expect(territories.regionIndexByNode.get("a3")).toBe(0);
    expect(territories.regionIndexByNode.get("b1")).toBe(1);
    expect(territories.regionIndexByNode.has("loner")).toBe(false);
  });

  it("keys regions and families by Group id, so hues stay put across rebuilds", () => {
    const again = buildOutlineTerritories(computeGroupingMembership({ ...input, nodes: [...input.nodes].reverse() }, [community]));
    expect(again.regions.map((region) => region.key)).toEqual(territories.regions.map((region) => region.key));
    expect(again.families.map((family) => family.key)).toEqual(territories.families.map((family) => family.key));
  });
});

describe("buildOutlineTerritories: group by folder then community on the shipped sample", () => {
  const membership = computeGroupingMembership(SAMPLE, [folder, community]);
  const territories = buildOutlineTerritories(membership);
  const familyNamed = (name: string) => territories.families.find((family) => family.name === name)!;

  it("draws the innermost Groups as regions", () => {
    const innermost = new Set([...membership.membership.values()].map((path) => path[path.length - 1]!));
    expect(new Set(territories.regions.map((region) => region.groupId))).toEqual(innermost);
  });

  it("takes each region's hue family from its top-level folder, looking past a folder that holds nearly everything", () => {
    // `src` holds 330 of 393 nodes: its sub-folders are the families, as in the prototype.
    const services = familyNamed("services");
    expect(services).toBeDefined();
    expect(services.regions.length).toBeGreaterThan(1);
    expect(territories.families.some((family) => family.name === "top level")).toBe(true);
    for (const index of services.regions) {
      expect(territories.regions[index]!.family).toBe(services.index);
    }
    expect(territories.nested).toBe(true);
  });

  it("keeps the communities of the files directly in src inside one `src` family, as the prototype does", () => {
    const src = familyNamed("src");
    expect(src).toBeDefined();
    expect(src.regions.length).toBeGreaterThan(1);
    expect(src.memberIds).toHaveLength(29);
    // No community of src's own files becomes a family of its own.
    for (const family of territories.families) {
      const group = membership.groups.find((candidate) => candidate.id === family.groupId)!;
      expect(group.keyIndex).toBe(0);
    }
  });

  it("marks the regions that gather Groups too small to stand alone", () => {
    const others = territories.regions.filter((region) => region.other);
    expect(others.length).toBeGreaterThan(0);
    expect(others.every((region) => region.name.startsWith("other"))).toBe(true);
  });

  it("shades a family's regions largest first, 0 for the largest", () => {
    const services = familyNamed("services");
    const shades = services.regions.map((index) => territories.regions[index]!.shade);
    expect(shades).toEqual(services.regions.map((_unused, k) => k));
    const sizes = services.regions.map((index) => territories.regions[index]!.memberIds.length);
    expect([...sizes].sort((a, b) => b - a)).toEqual(sizes);
  });

  it("counts a family's members across its regions", () => {
    for (const family of territories.families) {
      const total = family.regions.reduce((sum, index) => sum + territories.regions[index]!.memberIds.length, 0);
      expect(family.memberIds).toHaveLength(total);
    }
    const grouped = territories.regions.reduce((sum, region) => sum + region.memberIds.length, 0);
    expect(grouped).toBe(membership.membership.size);
  });

  it("is deterministic", () => {
    const again = buildOutlineTerritories(computeGroupingMembership(SAMPLE, [folder, community]));
    expect(again.regions.map((region) => [region.key, region.family, region.shade])).toEqual(
      territories.regions.map((region) => [region.key, region.family, region.shade]),
    );
  });
});

describe("buildOutlineTerritories: group by folder", () => {
  it("makes src's sub-folders the families, and the files directly in src their own region", () => {
    const territories = buildOutlineTerritories(computeGroupingMembership(SAMPLE, [folder]));
    const names = territories.families.map((family) => family.name);
    expect(names).toContain("services");
    expect(names).toContain("src");
    const src = territories.families.find((family) => family.name === "src")!;
    // Only the files directly under src/ (29 in the sample), not everything below it.
    expect(src.memberIds).toHaveLength(29);
  });
});

describe("buildOutlineTerritories: hidden territories (the category eye, #129)", () => {
  const membership = computeGroupingMembership(SAMPLE, [folder, community]);
  const all = buildOutlineTerritories(membership);
  const services = all.families.find((family) => family.name === "services")!;
  const epub = all.regions.find((region) => region.name === "EPUB Bible Import" && region.family === services.index)!;

  it("draws no territory for a hidden region; its nodes simply have none", () => {
    const hidden = buildOutlineTerritories(membership, new Set([epub.groupId]));
    expect(hidden.regions.some((region) => region.groupId === epub.groupId)).toBe(false);
    for (const id of epub.memberIds) expect(hidden.regionIndexByNode.has(id)).toBe(false);
    expect(hidden.regions).toHaveLength(all.regions.length - 1);
  });

  it("hides a family's inner regions with it", () => {
    const hidden = buildOutlineTerritories(membership, new Set([services.groupId]));
    expect(hidden.families.some((family) => family.groupId === services.groupId)).toBe(false);
    for (const id of services.memberIds) expect(hidden.regionIndexByNode.has(id)).toBe(false);
  });

  it("keeps keys stable for what stays, so hues stay put", () => {
    const hidden = buildOutlineTerritories(membership, new Set([epub.groupId]));
    const keys = new Set(all.regions.map((region) => region.key));
    expect(hidden.regions.every((region) => keys.has(region.key))).toBe(true);
  });
});
