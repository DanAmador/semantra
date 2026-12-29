import { existsSync, readFileSync } from "node:fs";

import { compactGraphFromProofMap, LEAN_READY_MAPPING } from "@semantra/core";
import type { Plan, PlanStep } from "@semantra/core/api";
import { beforeAll, describe, expect, it, vi } from "vitest";

import { applyPlan } from "./applyPlan";
import { compilePlan, type CompiledStep } from "./compilePlan";
import { compileRanking, sceneRankSource, type RankedAnswer } from "./compileRank";
import { readPlannerScene } from "./readPlannerScene";
import { buildSceneDigest } from "./sceneDigest";

import { useGraphStore } from "@/entities/brain/store";
import type { QueryTextContext } from "@/entities/query/command/text/queryTextTypes";
// Boot-time registration, as main.tsx does it.
import "@/entities/query/lib/connectors";
import { buildProofMapDataset, withinPayload } from "@/entities/query/lib/importedConnector/datasetGraph";
import { getImportedDataset } from "@/entities/query/lib/importedConnector/datasetStore";
import { importedDatasetId } from "@/entities/query/lib/importedConnector/identity";
import { rankSourceOf } from "@/entities/query/lib/importedConnector/rankSource";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import { importSampleGraph, MAP_OF_MATH_SAMPLE } from "@/features/datasets/model/sampleGraphs";
import { resolveProducerTargets } from "@/features/scene/derivation/resolveProducerTargets";

const planOf = (step: PlanStep): Plan => ({ label: "t", explanation: "", steps: [step], unresolved: [], warnings: [], suggestions: [] });

const nodes = [
  { id: "a1", label: "Algebra", type: "Area" },
  { id: "a2", label: "Topology", type: "Area" },
  ...["t1", "t2", "t3", "t4"].map((id) => ({ id, label: id.toUpperCase(), type: "Theorem" })),
];
const links = [
  { source: "t1", target: "a1", type: "in" },
  { source: "t2", target: "a1", type: "in" },
  { source: "t3", target: "a2", type: "in" },
  { source: "t2", target: "t1", type: "uses" },
  { source: "t3", target: "t1", type: "uses" },
  { source: "t3", target: "t2", type: "uses" },
];
const small = {
  nodes,
  kinds: ["Area", "Theorem"],
  fields: ["label"],
  relations: ["in", "uses"],
  selectedNodeIds: [],
  groups: [],
  rankSources: [sceneRankSource(nodes, links)],
};

describe("a rank step", () => {
  it("draws one query over exactly the top nodes, in order", () => {
    const { steps, diagnostics } = compilePlan(planOf({ step: "rank", rankBy: "important", kind: "theorem", limit: 2 }), small);
    expect(diagnostics).toEqual([]);
    const [step] = steps as Extract<CompiledStep, { kind: "commands" }>[];
    expect(step!.commands[0]).toMatchObject({ kind: "applyEffect", action: "highlight", source: { kind: "byId", ids: ["t1", "t2"] } });
    expect(step!.ranked!.rows).toEqual([
      { id: "t1", label: "T1", value: 2, each: "links point to it" },
      { id: "t2", label: "T2", value: 1, each: "links point to it" },
    ]);
    expect(step!.summary).toBe("Top 2 of 4 Theorem nodes, by how many links point to it");
  });

  it("counts one kind per node of another", () => {
    const { steps } = compilePlan(planOf({ step: "rank", rankBy: "count", kind: "Area", countKind: "Theorem" }), small);
    const { ranked } = steps[0] as { ranked: RankedAnswer };
    expect(ranked.rows.map((row) => [row.label, row.value])).toEqual([["Algebra", 2], ["Topology", 1]]);
  });

  it("orders by a number the nodes carry, and leaves out the ones without it", () => {
    const rated = nodes.map((node, at) => (node.type === "Theorem" && at > 2 ? { ...node, properties: { cites: at } } : node));
    const context = { ...small, fields: ["label", "cites"], rankSources: [sceneRankSource(rated, links)] };
    const { steps } = compilePlan(planOf({ step: "rank", rankBy: "field", field: "cites", kind: "Theorem" }), context);
    const { ranked } = steps[0] as { ranked: RankedAnswer };
    expect(ranked.rows.map((row) => [row.id, row.value, row.each])).toEqual([["t4", 5, "cites"], ["t3", 4, "cites"], ["t2", 3, "cites"]]);
    expect(ranked.measure).toBe("its cites");
  });

  it("says in plain words what it cannot rank", () => {
    const messages = (step: PlanStep) => compilePlan(planOf(step), small).diagnostics.map((diagnostic) => diagnostic.message);
    expect(messages({ step: "rank", kind: "Person" })).toEqual([`This Scene has no kind named "Person".`]);
    expect(messages({ step: "rank", restsOn: { op: "entity", label: "Nope" } })).toEqual([`No node is named "Nope".`]);
    expect(messages({ step: "rank", scope: { op: "where", field: "label", value: "x" } })).toEqual(["No node has label = x."]);
    expect(messages({ step: "rank", scope: { op: "neighbors", of: [{ op: "all" }] } })).toEqual([
      "A ranking can be kept to a kind, a folder or tag, a field's value, a Group or the selection.",
    ]);
    expect(messages({ step: "rank", scope: { op: "selected" } })).toEqual(["Nothing is selected."]);
  });
});

/** The map the site opens, imported as the site imports it. */
describe("ranking the bundled Map of math", () => {
  let context: QueryTextContext;
  let sourceId: string;
  const rank = (step: Omit<PlanStep, "step">) => {
    const compiled = compilePlan(planOf({ step: "rank", ...step }), readPlannerScene(context).compileContext);
    return { compiled, step: compiled.steps[0] as Extract<CompiledStep, { kind: "commands" }> };
  };

  beforeAll(async () => {
    useNamedQueryStore.getState().clear();
    useSceneDataSourceStore.getState().clearAll();
    useGraphStore.getState().resetScene();
    const text = readFileSync(new URL("../../../public/samples/map-of-math.json", import.meta.url), "utf8");
    const fetchImpl = vi.fn(async () => new Response(text)) as unknown as typeof fetch;
    const imported = await importSampleGraph(MAP_OF_MATH_SAMPLE, fetchImpl, { readWith: MAP_OF_MATH_SAMPLE.readyMappingId });
    sourceId = imported.sourceId;
    context = {
      knownKinds: ["Area", "Theorem", "Concept"],
      selectedNodeIds: [],
      activeSourceId: sourceId,
      dataSources: [{ sourceId, sourceName: "Map of math", connectorId: "imported", attached: true }],
    } as unknown as QueryTextContext;
  });

  it("names the five theorems most of Mathlib rests on, and joins them all through theorems that rest on several", () => {
    const { step } = rank({ rankBy: "important", kind: "Theorem" });
    expect(step.ranked!.rows.map((row) => [row.label, row.value])).toEqual([
      ["Cantor–Bernstein–Schroeder theorem", 35_559],
      ["Cantor's theorem", 34_907],
      ["Squeeze theorem", 30_505],
      ["Binomial theorem", 20_192],
      ["Intermediate value theorem", 15_759],
    ]);
    expect(step.ranked!.measure).toContain("rest on it");
    expect(step.ranked!.apart).toEqual([]);
    expect(step.ranked!.chains.length).toBeLessThanOrEqual(4);
    for (const chain of step.ranked!.chains) expect(chain.links.length).toBeLessThanOrEqual(4);
    // Every link said is a link of the file, the way the file has it.
    const dataset = getImportedDataset(sourceId)!;
    for (const link of step.ranked!.chains.flatMap((chain) => chain.links)) {
      const found = dataset.index.adjacency.get(link.source)!.some(
        (entry) => entry.neighborId === link.target && entry.direction === "out" && entry.relation === link.relation
      );
      expect(found).toBe(true);
    }
  });

  it("draws exactly its nodes: the ranked ones and the stops between them", async () => {
    const { compiled, step } = rank({ rankBy: "important", kind: "Theorem" });
    const applied = await applyPlan("Top five", compiled, { sourceId });
    const brain = useGraphStore.getState().brain;
    const drawn = new Set(
      useNamedQueryStore
        .getState()
        .queries.filter((query) => applied.queryIds.includes(query.id))
        .flatMap((query) => [...(resolveProducerTargets(brain, query)?.nodes ?? [])])
    );
    const expected = new Set([...step.ranked!.rows, ...step.ranked!.chains.flatMap((chain) => chain.stops)].map((node) => node.id));
    expect(drawn).toEqual(expected);
  });

  it("ranks Areas by the theorems in them, and says so", () => {
    const { step } = rank({ rankBy: "important", kind: "Area", limit: 3 });
    expect(step.ranked!.rows.map((row) => row.label)).toEqual(["Category theory", "General topology", "Group theory"]);
    expect(step.ranked!.measure).toContain("theorems are in it");
  });

  it("answers what a theorem rests on, by a name typed with a plain hyphen", () => {
    const { step } = rank({ restsOn: { op: "entity", label: "Heine-Borel theorem" } });
    expect(step.ranked!.rows.map((row) => row.label)).toContain("Tychonoff's theorem");
    expect(step.ranked!.rows.every((row) => row.value >= 1)).toBe(true);
    expect(step.summary).toMatch(/^What Heine–Borel theorem rests on/);
  });

  it("brings in ranked nodes the Scene does not draw, alone, and tells the planner their kind exists", () => {
    const { scene, compileContext } = readPlannerScene(context);
    const areas = compileContext.nodes.filter((node) => node.type === "Area");
    const compiled = compilePlan(planOf({ step: "rank", kind: "Theorem" }), { ...compileContext, nodes: areas });
    const step = compiled.steps[0] as Extract<CompiledStep, { kind: "commands" }>;
    const load = step.commands[0]!;
    if (load.family !== "remote" || load.proposal.plan.operation.kind !== "load") throw new Error("no load");
    const within = load.proposal.plan.operation.within!;
    const payload = withinPayload(getImportedDataset(sourceId)!, within);
    expect(payload.nodes.map((node) => node.id).sort()).toEqual([...within.roots].sort());
    expect(step.summary).toContain("loaded from Map of math");
    expect(buildSceneDigest({ ...scene, undrawnKinds: ["Lemma"] }).undrawnKinds).toEqual(["Lemma"]);
  });
});

const PROOF_MAP = new URL("../../../../../tools/lean-proofmap/out/mathlib-proofmap-10k.ndjson", import.meta.url);

/** The first 10,000 declarations of the real library: too few with a known name, so links decide. */
describe.skipIf(!existsSync(PROOF_MAP))("ranking a cut of all of Mathlib", () => {
  it("falls back to links in and names that measure, with chains that are the file's own links", () => {
    const graph = compactGraphFromProofMap([new Uint8Array(readFileSync(PROOF_MAP))]);
    const dataset = buildProofMapDataset({ id: importedDatasetId("cut", "cut"), name: "cut", file: { name: "cut.ndjson", json: null }, graph, withLean: true });
    const source = rankSourceOf(dataset, LEAN_READY_MAPPING.importance);
    const made = compileRanking({ source, by: "important", kind: "theorem" }, new Set())!;
    expect(made.ranked.rows).toHaveLength(5);
    expect(made.ranked.measure).toBe("how many links point to it");
    expect(made.ranked.rows.map((row) => row.value)).toEqual([...made.ranked.rows.map((row) => row.value)].sort((a, b) => b - a));
    for (const link of made.ranked.chains.flatMap((chain) => chain.links)) {
      expect(dataset.index.adjacency.get(link.source)!.some((entry) => entry.neighborId === link.target && entry.relation === link.relation)).toBe(true);
    }
  });
});
