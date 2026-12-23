import { readFileSync } from "node:fs";

import type { Plan } from "@semantra/core/api";
import { beforeEach, describe, expect, it } from "vitest";

import { applyPlan } from "./applyPlan";
import { compilePlan, withSourceEnds, type PlanCompileContext } from "./compilePlan";
import { readPlannerScene } from "./readPlannerScene";

import { useGraphStore } from "@/entities/brain/store";
import { parseRemoteQuery } from "@/entities/query/command/text/parseRemoteQuery";
import { pathCommandForEnds, type PickedEnd } from "@/entities/query/command/text/pathVerb";
import type { CommandGroup, QueryTextContext } from "@/entities/query/command/text/queryTextTypes";
// Boot-time registration, as main.tsx does it.
import "@/entities/query/lib/connectors";
import { useImportedDatasetStore } from "@/entities/query/lib/importedConnector/datasetStore";
import { resolveRemoteHost } from "@/entities/query/lib/remoteHost";
import { byId, pathThrough } from "@/entities/query/model/derivedQuery";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import { importGraphFile, type ImportedGraph } from "@/features/datasets/model/importGraph";
import { GRAPHIFY_SAMPLE } from "@/features/datasets/model/sampleGraphs";
import { resolvePathRoute } from "@/features/scene/derivation/pathRoute";
import { queryClient } from "@/shared/api/queryClient";

const group: CommandGroup = {
  groupingQueryId: "grouping-1",
  groupId: "g-v1",
  name: "v1.0.0",
  memberIds: ["i1", "r1"],
  structural: false,
};

const context: PlanCompileContext = {
  nodes: [
    { id: "r1", label: "v1.0.0", type: "Release", properties: { releaseOrder: 1 } },
    { id: "r2", label: "v1.1.0", type: "Release", properties: { releaseOrder: 2 } },
    { id: "i1", label: "Crash", type: "Issue", properties: { state: "closed", releaseOrder: 1 } },
    { id: "p1", label: "Octo Cat", type: "Person", properties: {} },
  ],
  kinds: ["Release", "Issue", "Person"],
  fields: ["label", "releaseOrder", "state"],
  relations: ["released_in"],
  selectedNodeIds: [],
  groups: [group],
};

const planOf = (steps: Plan["steps"]): Plan => ({ label: "t", explanation: "", steps, unresolved: [], warnings: [], suggestions: [] });

describe("compilePlan", () => {
  it("compiles an effect over a kind and a condition, defaulting the comparison to =", () => {
    const { steps, diagnostics } = compilePlan(
      planOf([
        {
          step: "effect",
          verb: "hide",
          target: { op: "and", of: [{ op: "kind", kind: "issue" }, { op: "where", field: "state", value: "closed" }] },
        },
      ]),
      context
    );
    expect(diagnostics).toEqual([]);
    expect(steps[0]).toMatchObject({
      kind: "commands",
      summary: "Hide Issue nodes that are also state = closed",
      commands: [
        {
          family: "traversal",
          kind: "applyEffect",
          action: "hide",
          source: {
            kind: "and",
            sources: [
              { kind: "byKind", nodeKind: "Issue" },
              { kind: "derive", source: { kind: "all" }, effectors: [{ kind: "filter", attr: "state", op: "=", value: "closed" }] },
            ],
          },
        },
      ],
    });
  });

  it("finds a named node by id or by name, and links one hop out with neighbors", () => {
    const { steps } = compilePlan(
      planOf([
        { step: "effect", verb: "highlight", target: { op: "neighbors", of: [{ op: "entity", label: "octo cat" }] } },
        { step: "effect", verb: "label", target: { op: "entity", id: "p1" } },
      ]),
      context
    );
    expect(steps[0]!.kind === "commands" && steps[0]!.commands[0]).toMatchObject({
      source: { kind: "derive", source: { kind: "byId", ids: ["p1"] }, effectors: [{ kind: "neighbors", depth: 1 }] },
    });
    expect(steps[1]!.summary).toBe('Label "Octo Cat"');
  });

  it("hides and highlights a Group the way its own menu does", () => {
    const { steps } = compilePlan(planOf([{ step: "effect", verb: "hide", target: { op: "group", group: "V1.0.0" } }]), context);
    expect(steps[0]!.kind === "commands" && steps[0]!.commands[0]).toEqual({
      family: "grouping",
      kind: "setMembersEffect",
      id: "grouping-1",
      group: { id: "g-v1", name: "v1.0.0" },
      memberIds: expect.any(Array),
      effect: "hide",
      on: true,
    });
  });

  it("compiles a Grouping, and a Timeline with one Block per value", () => {
    const { steps, diagnostics } = compilePlan(
      planOf([
        { step: "group", keys: [{ by: "field", name: "kind" }, { by: "algorithm", name: "louvain" }] },
        { step: "timeline", title: "Releases", orderBy: "releaseOrder", keys: [{ by: "relation", name: "released_in" }] },
      ]),
      context
    );
    expect(diagnostics).toEqual([]);
    expect(steps[0]!.kind === "commands" && steps[0]!.commands[0]).toEqual({
      family: "grouping",
      kind: "add",
      spec: { keys: [{ kind: "field", field: "kind" }, { kind: "algorithm", algorithm: "louvain" }] },
    });
    expect(steps[1]).toMatchObject({
      kind: "timeline",
      timeline: { title: "Releases", orderBy: "releaseOrder", values: ["1", "2"], bucketed: false },
      commands: [{ family: "grouping", kind: "add", spec: { keys: [{ kind: "relation", relation: "released_in" }] } }],
    });
  });

  it("steps a Timeline over a year of daily notes by month: the planner takes the palette's cap of 12 (ticket 123)", () => {
    const daily = Array.from({ length: 365 }, (_, index) => ({
      id: `d${index}`,
      label: `Day ${index}`,
      type: "Note",
      properties: { created: new Date(Date.UTC(2026, 0, 1 + index)).toISOString().slice(0, 10) },
    }));
    const { steps } = compilePlan(planOf([{ step: "timeline", title: "Notes", orderBy: "created" }]), {
      ...context,
      nodes: daily,
      kinds: ["Note"],
      fields: ["created"],
    });
    const timeline = steps[0]!.kind === "timeline" ? steps[0].timeline : null;
    expect(timeline?.values).toHaveLength(12);
    expect(timeline?.labels?.[2]).toBe("Mar 2026");
  });

  it("reads communities, or the algorithm's own name, as the one stored key, and summarises it as communities", () => {
    for (const name of ["communities", "Communities", "louvain"]) {
      const { steps, diagnostics } = compilePlan(planOf([{ step: "group", keys: [{ by: "algorithm", name }] }]), context);
      expect(diagnostics, name).toEqual([]);
      expect(steps[0]!.kind === "commands" && steps[0]!.commands[0], name).toEqual({
        family: "grouping",
        kind: "add",
        spec: { keys: [{ kind: "algorithm", algorithm: "louvain" }] },
      });
      expect(steps[0]!.summary, name).toBe("Group by communities");
    }
  });

  it("says why a step cannot compile, and still compiles the rest", () => {
    const { steps, diagnostics } = compilePlan(
      planOf([
        { step: "effect", verb: "dim", target: { op: "kind", kind: "Commit" } },
        { step: "effect", verb: "dim", target: { op: "selected" } },
        { step: "effect", verb: "hide", target: { op: "group", group: "v9" } },
        { step: "timeline", title: "x", orderBy: "nope" },
        { step: "effect", verb: "dim", target: { op: "not", of: [] } },
        { step: "effect", verb: "dim", target: { op: "all" } },
      ]),
      context
    );
    expect(diagnostics).toEqual([
      { step: 0, message: 'This Scene has no kind named "Commit".' },
      { step: 1, message: "Nothing is selected." },
      { step: 2, message: 'No Group named "v9" is shown.' },
      { step: 3, message: 'This Scene has no field named "nope".' },
      { step: 4, message: '"not" takes one selector.' },
    ]);
    expect(steps.map((step) => step.index)).toEqual([5]);
  });
});

const pathPlan = (from: string, to: string, via?: string) =>
  planOf([
    {
      step: "path",
      from: { op: "entity", label: from },
      to: { op: "entity", label: to },
      ...(via ? { via: { op: "entity", label: via } } : {}),
    },
  ]);

const commandsOf = (compiled: ReturnType<typeof compilePlan>) =>
  compiled.steps[0]?.kind === "commands" ? compiled.steps[0].commands : [];

const end = (id: string): PickedEnd => ({ id, label: context.nodes.find((node) => node.id === id)!.label!, origin: "graph" });

describe("compilePlan: path steps", () => {
  it("compiles a path between two Scene nodes to the command pathCommandForEnds returns", () => {
    const withRoute = { ...context, sceneRoute: () => true };
    const compiled = compilePlan(pathPlan("octo cat", "Crash"), withRoute);
    const expected = pathCommandForEnds({ from: [end("p1")], to: [end("i1")] }, withRoute, null)!;
    expect(expected.where).toBe("scene");
    expect(compiled.diagnostics).toEqual([]);
    expect(commandsOf(compiled)).toEqual([expected.command]);
    expect(compiled.steps[0]!.summary).toBe('Path from "Octo Cat" to "Crash"');
  });

  it("says so when an end is not in the Scene, or not joined, and no source finds paths", () => {
    expect(compilePlan(pathPlan("Octo Cat", "Nobody"), context).diagnostics).toEqual([
      { step: 0, message: 'The Scene has no node named "Nobody", and no attached source can find paths.' },
    ]);
    expect(compilePlan(pathPlan("Octo Cat", "Crash"), { ...context, sceneRoute: () => false }).diagnostics).toEqual([
      { step: 0, message: 'The Scene draws no route from "Octo Cat" to "Crash", and no attached source can find paths.' },
    ]);
  });

  it("keeps a path with a stop in the middle in the Scene, in order", () => {
    const compiled = compilePlan(pathPlan("Octo Cat", "Crash", "v1.0.0"), { ...context, sceneRoute: () => false });
    expect(commandsOf(compiled)).toEqual([
      {
        family: "traversal",
        kind: "applyEffect",
        source: pathThrough([byId(["p1"]), byId(["r1"]), byId(["i1"])]),
        effectors: [],
        action: "highlight",
        label: "path Octo Cat via v1.0.0 to Crash",
      },
    ]);
    expect(compilePlan(pathPlan("Octo Cat", "Crash", "Nobody"), context).diagnostics[0]!.message).toContain('"Nobody"');
  });
});

// On the bundled Graphify sample, read by the same import a drop runs, with the context the palette builds.
const FROM = "BibleEpubImportService";
const TO = "BibleTextFetcher";

const dropSample = () =>
  importGraphFile({
    name: GRAPHIFY_SAMPLE.fileName,
    text: readFileSync(new URL("../../../public/samples/obsidian-library-linker.graph.json", import.meta.url), "utf8"),
  });

const drawnNodes = () => {
  const { graph } = useGraphStore.getState().brain;
  const nodes: { id: string; label: string }[] = [];
  graph.forEachNode((id) => nodes.push({ id: String(id), label: String(graph.getNodeAttributes(id)?.label ?? id) }));
  return nodes;
};

const paletteContext = (imported: ImportedGraph): QueryTextContext => {
  return {
    knownKinds: [],
    entities: drawnNodes().map((node) => ({ ...node, type: null })),
    selectedNodeIds: [],
    selectedEdgeKeys: [],
    dataSources: [
      { sourceId: imported.sourceId, sourceName: imported.sourceName, connectorId: imported.connectorId, attached: true },
    ],
    activeSourceId: imported.sourceId,
    sceneRoute: (path) => resolvePathRoute(useGraphStore.getState().brain, path).edges.size > 0,
  };
};

const drawnLabels = () => drawnNodes().map((node) => node.label);

describe("compilePlan: a path the attached file finds", () => {
  beforeEach(() => {
    useNamedQueryStore.getState().clear();
    useSceneDataSourceStore.getState().clearAll();
    useGraphStore.getState().resetScene();
    useImportedDatasetStore.getState().clear();
    queryClient.clear();
  });

  const compileOnEmptyScene = async (from: string, to: string) => {
    const imported = await dropSample();
    useGraphStore.getState().resetScene();
    const asked = paletteContext(imported);
    const { compileContext } = readPlannerScene(asked);
    const plan = pathPlan(from, to);
    return { asked, compiled: compilePlan(plan, await withSourceEnds(plan, compileContext)) };
  };

  it("compiles ends the Scene does not hold to the source path the typed verb runs, and draws it", async () => {
    const { asked, compiled } = await compileOnEmptyScene(FROM, TO);
    expect(compiled.diagnostics).toEqual([]);
    const typed = await parseRemoteQuery(`path ${FROM} to ${TO}`, asked);
    const [command] = commandsOf(compiled);
    expect(command?.family === "remote" && command.proposal.plan.operation).toMatchObject({
      kind: "path",
      sources: [{ id: expect.any(String), label: FROM }],
      targets: [{ id: expect.any(String), label: TO }],
    });
    const ids = (plan: NonNullable<typeof typed>["plan"]) =>
      plan.operation.kind === "path" ? [plan.operation.sources, plan.operation.targets].map((list) => list.map((e) => e.id)) : [];
    expect(command?.family === "remote" && ids(command.proposal.plan)).toEqual(ids(typed!.plan));

    await applyPlan("Path", compiled);
    expect(drawnLabels()).toEqual(expect.arrayContaining([FROM, TO]));
    expect(drawnLabels().length).toBeLessThan(10);
  });

  it("runs the other steps and then says why, when the source cannot route", async () => {
    const { compiled } = await compileOnEmptyScene(FROM, TO);
    const [command] = commandsOf(compiled);
    if (command?.family !== "remote" || command.proposal.plan.operation.kind !== "path") throw new Error("no source path");
    command.proposal.plan.operation.targets = [{ id: "", label: "Zzzqx Nothing" }];
    const effect = compilePlan(planOf([{ step: "effect", verb: "dim", target: { op: "all" } }]), context);

    await expect(applyPlan("Path", { steps: [...compiled.steps, ...effect.steps], diagnostics: [] })).rejects.toThrow(
      "Zzzqx Nothing"
    );
    expect(useNamedQueryStore.getState().queries.some((query) => query.action === "dim" || query.label === "Dim everything")).toBe(true);
  });

  it("says which name the file does not have", async () => {
    const { compiled } = await compileOnEmptyScene(FROM, "Zzzqx Nothing");
    expect(compiled.steps).toEqual([]);
    expect(compiled.diagnostics[0]!.message).toContain('No node is named "Zzzqx Nothing" in the Scene or in ');
  });

  it("asks the palette's source only when it finds paths", async () => {
    const imported = await dropSample();
    const asked = paletteContext(imported);
    expect(readPlannerScene(asked).compileContext.pathHost).toEqual(
      resolveRemoteHost(asked.dataSources!, "path", { activeSourceId: imported.sourceId })
    );
    expect(readPlannerScene({ ...asked, dataSources: [] }).compileContext.pathHost).toBeNull();
  });
});
