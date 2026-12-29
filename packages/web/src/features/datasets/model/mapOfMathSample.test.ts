import { readFileSync } from "node:fs";

import { LEAN_HIDDEN_PROPERTIES, LEAN_READY_MAPPING, LEAN_WIKIDATA_PROPERTY, leanStatementsOf } from "@semantra/core";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { importSampleGraph, MAP_OF_MATH_SAMPLE, sampleGraphForReadyMapping, sampleGraphForSourceName, sampleGraphUrl } from "./sampleGraphs";

import type { BrainNodeAttributes } from "@/entities/brain/model/graphologyBrain.types";
import { useGraphStore } from "@/entities/brain/store";
// Boot-time registration, as main.tsx does it.
import "@/entities/query/lib/connectors";
import { containmentChildren, containmentRoots, resolveNodeRef } from "@/entities/query/lib/importedConnector/datasetGraph";
import { getImportedDataset, useImportedDatasetStore } from "@/entities/query/lib/importedConnector/datasetStore";
import { leanDocsAction, leanWikidataAction, openLinkAction } from "@/entities/query/lib/importedConnector/nodeActions";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import { useCommandPaletteStore } from "@/features/command-palette/commandPaletteStore";
import { buildNodePropertyTriples } from "@/features/scene/panels/modules/NodeDetails/nodePropertyTriples";
import { queryClient } from "@/shared/api/queryClient";

/**
 * #273: the bundled Map of math sample (`public/samples/map-of-math.json`, written by
 * `tools/lean-proofmap/scripts/map_of_math.py`) imports through the Lean Ready mapping, opens
 * whole with its 81 areas, six kinds of link (#279, 355) and 365 Wikidata-linked famous items (#278), and
 * each theorem's Mathlib docs URL opens like any node's link.
 */

const BUNDLED_TEXT = readFileSync(
  new URL("../../../../public/samples/map-of-math.json", import.meta.url),
  "utf8",
);

interface SampleLink { source: string; target: string; relation: string; weight?: number; steps?: number; through?: string[] }
const SAMPLE = JSON.parse(BUNDLED_TEXT) as { nodes: { id: string; label: string; type: string }[]; links: SampleLink[] };
const SAMPLE_COUNTS = SAMPLE.links.reduce<Record<string, number>>((counts, link) => {
  counts[link.relation] = (counts[link.relation] ?? 0) + 1;
  return counts;
}, {});

const brain = () => useGraphStore.getState().brain.graph;

beforeEach(() => {
  useNamedQueryStore.getState().clear();
  useSceneDataSourceStore.getState().clearAll();
  useGraphStore.getState().resetScene();
  useImportedDatasetStore.getState().clear();
  useCommandPaletteStore.getState().close();
  queryClient.clear();
});

describe("the bundled Map of math sample (#273)", () => {
  it("is offered on the Lean Ready mapping and resolves by its name and file stem", () => {
    expect(sampleGraphForReadyMapping(LEAN_READY_MAPPING.id)).toBe(MAP_OF_MATH_SAMPLE);
    expect(sampleGraphForSourceName(MAP_OF_MATH_SAMPLE.name)).toBe(MAP_OF_MATH_SAMPLE);
    expect(sampleGraphForSourceName("map-of-math")).toBe(MAP_OF_MATH_SAMPLE);
  });

  it("imports the real bundled file through Lean's ready mapping with areas, weighted links and Wikidata-linked theorems", async () => {
    const fetchImpl = vi.fn(async (url: string | URL | Request) =>
      String(url) === sampleGraphUrl(MAP_OF_MATH_SAMPLE)
        ? new Response(BUNDLED_TEXT)
        : new Response("", { status: 404 }),
    ) as unknown as typeof fetch;

    const imported = await importSampleGraph(MAP_OF_MATH_SAMPLE, fetchImpl, {
      readWith: MAP_OF_MATH_SAMPLE.readyMappingId,
    });
    const dataset = getImportedDataset(imported.sourceId)!;

    expect(dataset.name).toBe(MAP_OF_MATH_SAMPLE.name);
    expect(dataset.readWith).toEqual({ id: "lean", name: "Lean" });
    // Opens whole into the Scene (not truncated to the 10 umbrella roots), without opening the palette.
    expect(brain().order).toBe(446);
    expect(useCommandPaletteStore.getState().isOpen).toBe(false);

    // Blueprint: Area, Theorem & Concept kinds; `part of` nests (parent at target), the other five links are dependencies.
    expect(Object.fromEntries(dataset.blueprint.kinds.map((kind) => [kind.name, kind.count]))).toEqual({
      Theorem: 196,
      Concept: 169,
      Area: 81,
    });
    expect(new Set(dataset.blueprint.relations.map((rel) => rel.name))).toEqual(
      new Set(["part of", "builds on", "proves with", "is about", "uses", "rests on"]),
    );
    expect(dataset.blueprint.relations.find((rel) => rel.name === "part of")).toMatchObject({
      character: "containment",
      parentEnd: "target",
    });
    for (const name of ["builds on", "proves with", "is about", "uses", "rests on"]) {
      expect(dataset.blueprint.relations.find((rel) => rel.name === name)).toMatchObject({ character: "dependency" });
    }

    // #279: the areas still nest through `part of`: only top-level areas are roots, a famous item sits
    // under its area and an area under its parent.
    const sceneId = (raw: string) => resolveNodeRef(dataset, raw)!;
    const childrenOf = containmentChildren(dataset);
    const roots = containmentRoots(dataset);
    expect(roots.length).toBeGreaterThan(0);
    expect(roots.length).toBeLessThan(81);
    for (const root of roots) expect(brain().getNodeAttribute(root, "type")).toBe("Area");
    const banachArea = SAMPLE.links.find((link) => link.source === "wikidata:Q220680" && link.relation === "part of")!.target;
    expect(childrenOf(sceneId(banachArea))).toContain(sceneId("wikidata:Q220680"));
    const subArea = SAMPLE.links.find((link) => link.relation === "part of" && !link.source.startsWith("wikidata:"))!;
    expect(childrenOf(sceneId(subArea.target))).toContain(sceneId(subArea.source));

    // Areas carry theorem counts as numeric properties.
    const areas: BrainNodeAttributes[] = [];
    const theorems: BrainNodeAttributes[] = [];
    brain().forEachNode((_id, attrs) => {
      const node = attrs as BrainNodeAttributes;
      if (node.type === "Area") areas.push(node);
      if (node.type === "Theorem" || node.type === "Concept") theorems.push(node);
    });
    expect(areas).toHaveLength(81);
    expect(areas.some((area) => typeof area.properties?.theorems === "number" && (area.properties.theorems as number) > 10_000)).toBe(true);

    // Area-to-area links (builds on, proves with) carry positive numeric weights.
    const areaWeights: Record<string, number[]> = { "builds on": [], "proves with": [] };
    brain().forEachEdge((_key, attrs) => {
      const weights = areaWeights[attrs.type as string];
      if (weights) {
        const weight = (attrs.properties as Record<string, unknown> | undefined)?.weight;
        if (typeof weight === "number" && weight > 0) weights.push(weight);
      }
    });
    expect(areaWeights["builds on"]).toHaveLength(SAMPLE_COUNTS["builds on"]);
    expect(areaWeights["proves with"]).toHaveLength(SAMPLE_COUNTS["proves with"]);
    expect(Math.max(...areaWeights["builds on"]!)).toBeGreaterThan(10_000);
    expect(Math.max(...areaWeights["proves with"]!)).toBeGreaterThan(10_000);

    // Famous theorems carry Wikidata ids and Mathlib docs URLs that open like any node's link.
    expect(theorems).toHaveLength(365);
    const pythagorean = theorems.find((node) => node.properties?.wikidata === "Q11518");
    expect(pythagorean).toBeDefined();
    expect(pythagorean!.label).toBe("Pythagorean theorem");
    const docsUrl = pythagorean!.properties?.docsUrl;
    expect(docsUrl).toMatch(/^https:\/\/leanprover-community\.github\.io\/mathlib4_docs\/Mathlib\/.+\.html#/);
    // One Open Mathlib docs action, never also a generic Open page row.
    expect(openLinkAction.appliesTo?.(pythagorean!)).toBe(false);
    expect(leanDocsAction.href?.(pythagorean!)).toBe(docsUrl);
  });

  // #277: every famous item has a plain name (never a bare Wikidata id) and is a Theorem or a Concept.
  describe("famous items' names and kinds (#277)", () => {
        interface SampleNode {
      id: string;
      label: string;
      type: string;
      wikidata?: string;
      docsUrl?: string;
      statements?: string[];
      statementKinds?: string[];
      statementDocs?: string[];
    }
    /** A node's statements as rows, from the three lists the script writes. */
    const statementsOf = (node: SampleNode) => node.statements!.map((decl, i) => ({ decl, leanKind: node.statementKinds![i]!, docsUrl: node.statementDocs![i]! }));
    const nodes = (JSON.parse(BUNDLED_TEXT) as { nodes: SampleNode[] }).nodes;
    const famous = nodes.filter((node) => node.type !== "Area");

    it("names no node by a Wikidata id and uses only the kinds Area, Theorem and Concept", () => {
      expect(nodes.filter((node) => /^Q\d+$/.test(node.label))).toEqual([]);
      expect(new Set(nodes.map((node) => node.type))).toEqual(new Set(["Area", "Theorem", "Concept"]));
    });

    it("calls Q83478 'group', a Concept, and keeps its Lean names", () => {
      const group = famous.filter((node) => node.wikidata === "Q83478");
      expect(group).toHaveLength(1);
      expect(group[0]!.label).toBe("group");
      expect(group[0]!.type).toBe("Concept");
      expect(group[0]!.statements!).toContain("Group");
    });

    it("is a Theorem exactly when one of its Lean statements is a theorem, and keeps every Lean name", () => {
      for (const node of famous) {
        expect(node.statements!.length).toBeGreaterThan(0);
        expect(node.statementKinds).toHaveLength(node.statements!.length);
        expect(node.statementDocs).toHaveLength(node.statements!.length);
        for (const statement of node.statements!) expect(statement).toBeTruthy();
        expect(node.type).toBe(node.statementKinds!.includes("theorem") ? "Theorem" : "Concept");
      }
    });

    // #278: one node per famous thing, listing its Lean statements.
    it("has one famous node per Wikidata id, and its statements add up to the 441 Wikidata-linked declarations", () => {
      // The id sits under the same property name all of Mathlib's reader gives it.
      expect(LEAN_WIKIDATA_PROPERTY).toBe("wikidata");
      const ids = famous.map((node) => node.wikidata);
      expect(ids.every((id) => typeof id === "string" && /^Q\d+$/.test(id))).toBe(true);
      expect(new Set(ids).size).toBe(famous.length);
      expect(famous).toHaveLength(365);
      expect(famous.reduce((sum, node) => sum + node.statements!.length, 0)).toBe(441);
    });

    it("lists the Lean statements of a famous theorem, each with its Mathlib docs page", () => {
      const docsPage = /^https:\/\/leanprover-community\.github\.io\/mathlib4_docs\/.+\.html#.+/;
      const byLabel = (label: string) => famous.filter((node) => node.label === label);
      // One node named Mean value theorem (it was 2, not 10: see ticket 278's comment); Darboux's theorem holds 10.
      const meanValue = byLabel("Mean value theorem");
      expect(meanValue).toHaveLength(1);
      expect(meanValue[0]!.statements!.slice().sort()).toEqual([
        "exists_deriv_eq_slope",
        "exists_ratio_deriv_eq_ratio_slope",
      ]);
      const darboux = byLabel("Darboux's theorem (analysis)");
      expect(darboux).toHaveLength(1);
      expect(darboux[0]!.statements).toHaveLength(10);
      for (const node of famous) {
        for (const statement of statementsOf(node)) expect(statement.docsUrl).toMatch(docsPage);
        expect(statement0Url(node)).toBe(node.docsUrl);
      }
    });

    const statement0Url = (node: SampleNode) => node.statementDocs![0]!;
  });

  // #279: five links instead of two; 355: `rests on`, the chains between theorems.
  describe("the six links (#279)", () => {
    const byId = new Map(SAMPLE.nodes.map((node) => [node.id, node]));
    const famous = (id: string) => byId.get(id)!.type !== "Area";

    it("has exactly the link kinds part of, builds on, proves with, is about, uses and rests on", () => {
      expect(new Set(Object.keys(SAMPLE_COUNTS))).toEqual(new Set(["part of", "builds on", "proves with", "is about", "uses", "rests on"]));
    });

    it("joins areas by builds on and proves with, and famous items by is about (theorem to concept) and uses", () => {
      for (const link of SAMPLE.links) {
        const from = byId.get(link.source)!.type;
        const to = byId.get(link.target)!.type;
        if (link.relation === "builds on" || link.relation === "proves with") expect([from, to, link.weight! > 0]).toEqual(["Area", "Area", true]);
        if (link.relation === "is about") expect([from, to]).toEqual(["Theorem", "Concept"]);
        if (link.relation === "uses") expect(famous(link.source) && famous(link.target)).toBe(true);
        if (link.relation === "rests on") {
          expect([from, to]).toEqual(["Theorem", "Theorem"]);
          // `through` names the Lean steps between: one fewer than the uses, two to eight of them.
          expect(link.through).toHaveLength(link.steps! - 1);
          expect(link.steps! >= 2 && link.steps! <= 8).toBe(true);
        }
        if (link.relation === "part of") expect(to).toBe("Area");
      }
    });

    it("says Banach fixed-point theorem is about a complete space, links no famous node to itself, and never says uses where is about is said", () => {
      const banach = SAMPLE.nodes.find((node) => node.label === "Banach fixed-point theorem")!;
      const about = SAMPLE.links
        .filter((link) => link.source === banach.id && link.relation === "is about")
        .map((link) => byId.get(link.target)!);
      expect(about.some((node) => node.type === "Concept" && /complete .*space/.test(node.label))).toBe(true);
      expect(SAMPLE.links.filter((link) => link.source === link.target)).toEqual([]);
      const aboutPairs = new Set(SAMPLE.links.filter((link) => link.relation === "is about").map((link) => `${link.source}>${link.target}`));
      expect(SAMPLE.links.some((link) => link.relation === "uses" && aboutPairs.has(`${link.source}>${link.target}`))).toBe(false);
    });

    it("stays under 1 MB", () => {
      expect(new TextEncoder().encode(BUNDLED_TEXT).length).toBeLessThan(1_000_000);
    });
  });
});

// #280: a famous node opens Wikidata from a button, hides the raw id, and lists its Lean statements.
describe("a famous node of the bundled sample in the inspector (#280)", () => {
  const importSample = async () => {
    const fetchImpl = vi.fn(async (url: string | URL | Request) =>
      String(url) === sampleGraphUrl(MAP_OF_MATH_SAMPLE)
        ? new Response(BUNDLED_TEXT, { status: 200, headers: { "content-type": "application/json" } })
        : new Response("", { status: 404 }),
    );
    await importSampleGraph(MAP_OF_MATH_SAMPLE, fetchImpl as unknown as typeof fetch);
  };
  const famousNode = (label: string): BrainNodeAttributes => {
    let found: BrainNodeAttributes | undefined;
    brain().forEachNode((_id, attrs) => {
      if ((attrs as BrainNodeAttributes).label === label) found = attrs as BrainNodeAttributes;
    });
    return found!;
  };

  it("offers Open on Wikidata at the Wikidata address of its id, and shows no bare id, docs address or raw statements as a property", async () => {
    await importSample();
    const node = famousNode("Mean value theorem");
    expect(node.properties?.wikidata).toBe("Q189136");
    expect(leanWikidataAction.appliesTo?.(node)).toBe(true);
    expect(leanWikidataAction.href?.(node)).toBe("https://www.wikidata.org/wiki/Q189136");
    expect(leanWikidataAction.label).toBe("Open on Wikidata");
    expect(leanDocsAction.appliesTo?.(node)).toBe(true);

    const triples = buildNodePropertyTriples(node.id, node as unknown as Record<string, unknown>, node.type, { classes: {}, datatypeProperties: {} });
    const shown = triples.map((triple) => triple.value ?? "");
    expect(triples.map((triple) => triple.predicate.toLowerCase())).not.toContain("wikidata");
    expect(shown.some((value) => /^Q\d+$/.test(value))).toBe(false);
    expect(shown.some((value) => value.includes("mathlib4_docs"))).toBe(false);
    for (const hidden of LEAN_HIDDEN_PROPERTIES) expect(triples.some((triple) => triple.id.endsWith(`|${hidden}`))).toBe(false);
  });

  it("gives every famous node an Open on Wikidata action and no bare id in its list", async () => {
    await importSample();
    let famousCount = 0;
    brain().forEachNode((_id, attrs) => {
      const node = attrs as BrainNodeAttributes;
      if (node.type === "Area") return;
      famousCount += 1;
      expect(leanWikidataAction.href?.(node)).toBe(`https://www.wikidata.org/wiki/${node.properties?.wikidata}`);
      const triples = buildNodePropertyTriples(node.id, node as unknown as Record<string, unknown>, node.type, { classes: {}, datatypeProperties: {} });
      expect(triples.some((triple) => /^Q\d+$/.test(triple.value ?? ""))).toBe(false);
    });
    expect(famousCount).toBe(365);
  });

  it("offers Mean value theorem's Lean statements (2 in the real data) and Darboux's theorem's 10, each with a docs address", async () => {
    await importSample();
    const meanValue = leanStatementsOf(famousNode("Mean value theorem").properties);
    expect(meanValue.map((statement) => statement.decl).sort()).toEqual(["exists_deriv_eq_slope", "exists_ratio_deriv_eq_ratio_slope"]);
    const darboux = leanStatementsOf(famousNode("Darboux's theorem (analysis)").properties);
    expect(darboux).toHaveLength(10);
    for (const statement of [...meanValue, ...darboux]) {
      expect(statement.docsUrl).toMatch(/^https:\/\/leanprover-community\.github\.io\/mathlib4_docs\/.+\.html#.+/);
    }
  });
});
