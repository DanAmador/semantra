// One path verb (#262), on real data: the bundled Graphify sample, read by the same import a drop
// runs. `path A to B` is a Scene route while the Scene draws one, and a fetch from the dropped file
// when it does not; `fetch path A to B` still parses. The fetch brings in only the route's nodes and
// leaves a path Query whose row reads the route as a chain.
import { readFileSync } from "node:fs";

import { beforeEach, describe, expect, it } from "vitest";

import { parseCommandText } from "./parseCommandText";
import { parseRemoteQuery } from "./parseRemoteQuery";
import { readPathVerb } from "./pathVerb";
import type { QueryTextContext } from "./queryTextTypes";

import { useGraphStore } from "@/entities/brain/store";
import { fetchedRouteQueryId, remoteQueryIdFor } from "@/entities/query/command/remoteCommandHandler";
import { runQueryCommand } from "@/entities/query/command/runQueryCommand";
// Boot-time registration, as main.tsx does it.
import "@/entities/query/lib/connectors";
import { useImportedDatasetStore } from "@/entities/query/lib/importedConnector/datasetStore";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import { importGraphFile, type ImportedGraph } from "@/features/datasets/model/importGraph";
import { GRAPHIFY_SAMPLE } from "@/features/datasets/model/sampleGraphs";
import { printRouteChain, resolvePathRoute, routeChain } from "@/features/scene/derivation/pathRoute";
import { queryClient } from "@/shared/api/queryClient";

const SAMPLE_TEXT = readFileSync(
  new URL("../../../../../public/samples/obsidian-library-linker.graph.json", import.meta.url),
  "utf8",
);

/** Drop the sample: the whole file is read, attached and drawn, as a drop does today. */
const dropSample = () => importGraphFile({ name: GRAPHIFY_SAMPLE.fileName, text: SAMPLE_TEXT });

/** The node ids the Scene draws now. */
const drawnIds = (): string[] => {
  const ids: string[] = [];
  useGraphStore.getState().brain.graph.forEachNode((id) => ids.push(String(id)));
  return ids;
};

/** The palette's context for the Scene now: its drawn nodes, the dropped file bound, the live route check. */
const contextFor = (imported: ImportedGraph): QueryTextContext => {
  const { graph } = useGraphStore.getState().brain;
  return {
    knownKinds: [],
    entities: drawnIds().map((id) => {
      const attributes = graph.getNodeAttributes(id);
      return { id, label: String(attributes?.label ?? id), type: (attributes?.type as string | undefined) ?? null };
    }),
    selectedNodeIds: [],
    selectedEdgeKeys: [],
    dataSources: [
      { sourceId: imported.sourceId, sourceName: imported.sourceName, connectorId: imported.connectorId, attached: true },
    ],
    activeSourceId: imported.sourceId,
    // The same check the palette uses (`sceneDrawsRoute`): a route among what is drawn now.
    sceneRoute: (path) => resolvePathRoute(useGraphStore.getState().brain, path).edges.size > 0,
  };
};

/** Empty the Scene but keep the dropped file read and bound: what a query-driven entry leaves. */
const emptyScene = () => useGraphStore.getState().resetScene();

const FROM = "BibleEpubImportService";
const TO = "BibleTextFetcher";

beforeEach(() => {
  useNamedQueryStore.getState().clear();
  useSceneDataSourceStore.getState().clearAll();
  useGraphStore.getState().resetScene();
  useImportedDatasetStore.getState().clear();
  queryClient.clear();
});

describe("one path verb (#262) on the dropped Graphify sample", () => {
  it("reads `path A to B` as a Scene route when the Scene draws one", async () => {
    const imported = await dropSample();
    const context = contextFor(imported);

    const reading = readPathVerb(`path ${FROM} to ${TO}`, context);
    expect(reading?.kind).toBe("scene");

    // The palette's row is the Scene path, runnable, and the source is not asked.
    const [row] = parseCommandText(`path ${FROM} to ${TO}`, context);
    expect(row?.disabled).toBe(false);
    expect(row?.commands[0]).toMatchObject({ family: "traversal", kind: "applyEffect", source: { kind: "path" } });
    expect(await parseRemoteQuery(`path ${FROM} to ${TO}`, context)).toBeNull();
  });

  it("reads `path A to B` as a fetch from the file when the ends are not drawn, and loads only the route", async () => {
    const imported = await dropSample();
    const dataset = useImportedDatasetStore.getState().datasets.get(imported.sourceId)!;
    emptyScene();
    const context = contextFor(imported);
    expect(context.entities).toHaveLength(0);

    const reading = readPathVerb(`path ${FROM} to ${TO}`, context);
    expect(reading).toMatchObject({ kind: "fetch", reason: "not-drawn", alias: false, host: { sourceId: imported.sourceId } });
    // No Scene row stands in for it: the source's proposal is the answer.
    expect(parseCommandText(`path ${FROM} to ${TO}`, context).some((row) => row.commands[0]?.family === "traversal")).toBe(false);

    const proposal = await parseRemoteQuery(`path ${FROM} to ${TO}`, context);
    expect(proposal?.unresolved).toEqual([]);
    expect(proposal?.plan).toMatchObject({ sourceId: imported.sourceId, operation: { kind: "path" } });

    await runQueryCommand({ family: "remote", proposal: proposal! });

    // Only the route came in: a handful of the file's 393 nodes, its ends among them.
    const { brain } = useGraphStore.getState();
    const labelOf = (id: string) => String(brain.graph.getNodeAttribute(id, "label"));
    const drawn = drawnIds();
    expect(drawn.length).toBeGreaterThan(1);
    expect(drawn.length).toBeLessThan(10);
    expect(dataset.index.nodes.size).toBe(393);
    expect(drawn.map(labelOf)).toEqual(expect.arrayContaining([FROM, TO]));

    // The route is held as a path Query under its fetch, and its row reads as a chain end to end.
    const remoteId = remoteQueryIdFor(proposal!);
    const route = useNamedQueryStore.getState().queries.find((q) => q.id === fetchedRouteQueryId(remoteId));
    expect(route).toMatchObject({ parentId: remoteId, producer: { kind: "pipeline", source: { kind: "path" } } });
    const source = route!.producer.kind === "pipeline" ? route!.producer.source : undefined;
    const chain = routeChain(brain, source as Parameters<typeof routeChain>[1]);
    expect(chain).not.toBeNull();
    expect(chain!.map((step) => step.label)[0]).toBe(FROM);
    expect(chain!.map((step) => step.label).at(-1)).toBe(TO);
    expect(chain).toHaveLength(drawn.length);
    expect(printRouteChain(chain!)).toMatch(new RegExp(`^${FROM} [-←].*${TO}$`));

    // Now the Scene draws the route, so the same words read as a Scene path.
    expect(readPathVerb(`path ${FROM} to ${TO}`, contextFor(imported))?.kind).toBe("scene");
  });

  it("asks the file when both ends are drawn but the Scene does not join them", async () => {
    const imported = await dropSample();
    emptyScene();
    for (const name of [FROM, TO]) {
      const find = await parseRemoteQuery(`find ${name}`, contextFor(imported));
      await runQueryCommand({ family: "remote", proposal: find! });
    }
    const context = contextFor(imported);
    expect(context.entities.map((e) => e.label).sort()).toEqual([FROM, TO].sort());

    const reading = readPathVerb(`path ${FROM} to ${TO}`, context);
    expect(reading).toMatchObject({ kind: "fetch", reason: "no-route" });
    // The drawn nodes are the ends as they are: no second search by name.
    const idOf = (label: string) => context.entities.find((e) => e.label === label)!.id;
    expect(reading?.kind === "fetch" && [reading.from.entity?.id, reading.to.entity?.id]).toEqual([idOf(FROM), idOf(TO)]);
    const proposal = await parseRemoteQuery(`path ${FROM} to ${TO}`, context);
    expect(proposal?.plan.operation).toMatchObject({ kind: "path" });
  });

  it("still parses `fetch path A to B` as a fetch, and a Scene-only path (via, avoiding) stays the Scene's", async () => {
    const imported = await dropSample();
    const context = contextFor(imported);

    // The alias always asks the source, even with a route drawn.
    expect(readPathVerb(`fetch path ${FROM} to ${TO}`, context)).toMatchObject({ kind: "fetch", alias: true });
    const proposal = await parseRemoteQuery(`fetch path ${FROM} to ${TO}`, context);
    expect(proposal?.unresolved).toEqual([]);
    // It prints as the alias, so a saved line reads back as the same fetch.
    expect(proposal?.canonicalText).toMatch(new RegExp(`^fetch path ${FROM} \\(.+\\) to ${TO} \\(.+\\)$`));

    emptyScene();
    expect(readPathVerb(`path ${FROM} to ${TO} within 3 hops`, contextFor(imported))?.kind).toBe("scene");
  });

  it("searches only the bound file: a second dropped file's names never resolve the first file's path", async () => {
    const imported = await dropSample();
    // A second file with a node named like one end of the first file's path.
    const other = await importGraphFile({
      name: "other.graph.json",
      text: JSON.stringify({ nodes: [{ id: "x1", label: `${FROM} twin` }, { id: "x2", label: "Lonely" }], links: [] }),
    });
    expect(other.sourceId).not.toBe(imported.sourceId);
    emptyScene();

    const proposal = await parseRemoteQuery(`path ${FROM} twin to ${TO}`, contextFor(imported));
    // "BibleEpubImportService twin" is only in the other file: the bound file does not find it.
    expect(proposal?.plan.sourceId).toBe(imported.sourceId);
    expect(proposal?.unresolved.map((term) => term.text)).toEqual([`${FROM} twin`]);
  });
});
