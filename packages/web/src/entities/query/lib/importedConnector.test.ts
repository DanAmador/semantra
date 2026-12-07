import { readFileSync } from "node:fs";

import { inferMapping, readyMappingById } from "@semantra/core";
import { beforeEach, describe, expect, it } from "vitest";

import { ImportedFileError, importedConnector } from "./importedConnector";
import { useImportedDatasetStore } from "./importedConnector/datasetStore";
import { parseImportedSceneId } from "./importedConnector/identity";
import { resolveImportedMatchTerms } from "./importedConnector/matchTerms";

import type { BrainNodeAttributes } from "@/entities/brain/model/graphologyBrain.types";
import type { RemoteOperation, RemoteQueryPlan } from "@/entities/query/model/remoteQuery";

const SAMPLE_NAME = "obsidian-library-linker.graph.json";
const SAMPLE_TEXT = readFileSync(
  new URL("../../../../public/samples/obsidian-library-linker.graph.json", import.meta.url),
  "utf8",
);
const HUB_RAW_ID = "src_services_bibleepubimportservice_bibleepubimportservice";

const importSample = () => importedConnector.fileImport.importFile({ name: SAMPLE_NAME, text: SAMPLE_TEXT });

const planOn = (sourceId: string, operation: RemoteOperation): RemoteQueryPlan => ({
  kind: "remote",
  connectorId: importedConnector.id,
  sourceId,
  sourceName: "obsidian-library-linker",
  operation,
});

const run = (sourceId: string, operation: RemoteOperation) =>
  importedConnector.executeRemoteQuery(planOn(sourceId, operation));

const hubSceneId = (sourceId: string) => `${sourceId}:${HUB_RAW_ID}`;

beforeEach(() => {
  useImportedDatasetStore.getState().clear();
});

describe("importedConnector file import", () => {
  it("registers the Graphify sample under its file stem", () => {
    const source = importSample();
    expect(source).toMatchObject({
      sourceName: "obsidian-library-linker",
      kindLabel: "Graphify import",
      nodeCount: 393,
      linkCount: 515,
    });
    expect(source.sourceId).toMatch(/^imported-obsidian-library-linker-[a-z0-9]+$/);
    expect(importedConnector.isSourceAvailable(source.sourceId)).toBe(true);
  });

  it("keeps the file as read and the Mapping it was read with, so the Dataset can be read again", () => {
    const source = importSample();
    const dataset = useImportedDatasetStore.getState().datasets.get(source.sourceId)!;
    expect(dataset.files).toEqual([{ name: SAMPLE_NAME, json: JSON.parse(SAMPLE_TEXT) }]);
    // A Graphify file fits Graphify's ready mapping, so it is read with it (#141).
    expect(dataset.readWith).toEqual({ id: "graphify", name: "Graphify" });
    expect(dataset.fileMapping).toEqual(readyMappingById("graphify")!.mapping);
  });

  it("infers the Mapping for a file no ready mapping fits, and says it was read with none", () => {
    const text = JSON.stringify({ nodes: [{ id: "a" }, { id: "b" }], links: [{ source: "a", target: "b" }] });
    const imported = importedConnector.fileImport.importFile({ name: "tiny.json", text });
    const dataset = useImportedDatasetStore.getState().datasets.get(imported.sourceId)!;
    expect(dataset.readWith).toBeNull();
    expect(dataset.kindLabel).toBe("Graph file import");
    expect(dataset.fileMapping).toEqual(inferMapping(dataset.files));
  });

  it("is idempotent for the same file", () => {
    const first = importSample();
    const second = importSample();
    expect(second.sourceId).toBe(first.sourceId);
    expect(useImportedDatasetStore.getState().datasets.size).toBe(1);
  });

  it.each([
    ["not json at all", /not valid JSON/],
    ['{"links": []}', /no "nodes" list/],
    ['{"nodes": []}', /no "links" or "edges" list/],
    ['{"nodes": [], "links": []}', /no nodes to show/],
    ["[1, 2]", /not a graph/],
  ])("rejects %s with a readable error", (text, message) => {
    expect(() => importedConnector.fileImport.importFile({ name: "bad.json", text })).toThrow(ImportedFileError);
    expect(() => importedConnector.fileImport.importFile({ name: "bad.json", text })).toThrow(message);
    expect(useImportedDatasetStore.getState().datasets.size).toBe(0);
  });

  it("lists, notifies about and removes imported sources", () => {
    const seen: number[] = [];
    const unsubscribe = importedConnector.fileImport.subscribe(() => {
      seen.push(importedConnector.fileImport.listSources().length);
    });
    expect(importedConnector.fileImport.listSources()).toEqual([]);

    const source = importSample();
    const listed = importedConnector.fileImport.listSources();
    expect(listed).toEqual([source]);
    // Stable snapshot until something changes (useSyncExternalStore contract).
    expect(importedConnector.fileImport.listSources()).toBe(listed);

    importedConnector.fileImport.remove(source.sourceId);
    expect(importedConnector.fileImport.listSources()).toEqual([]);
    expect(seen).toEqual([1, 0]);
    unsubscribe();
  });

  it("words every rejection in plain language (no format jargon)", () => {
    for (const text of ['{"links": []}', '{"nodes": []}', "[1, 2]"]) {
      try {
        importedConnector.fileImport.importFile({ name: "bad.json", text });
      } catch (error) {
        expect(String(error)).not.toMatch(/node-link/i);
      }
    }
  });

  it("does not enforce a byte limit before reading so big files can be parsed", () => {
    expect(importedConnector.fileImport.maxBytes).toBeUndefined();
  });

  it("declares its capabilities as data", () => {
    expect([...importedConnector.capabilities].sort()).toEqual(["expand", "load", "path", "search", "semantic"]);
    expect(importedConnector.materialization).toBe("client-import");
  });
});

describe("importedConnector.executeRemoteQuery", () => {
  it("load returns the whole graph with namespaced ids and file provenance", async () => {
    const { sourceId } = importSample();
    const result = await run(sourceId, { kind: "load" });
    expect(result.payload.nodes).toHaveLength(393);
    expect(result.payload.links).toHaveLength(515);
    const hub = result.payload.nodes.find((node) => node.id === hubSceneId(sourceId));
    expect(hub).toMatchObject({ label: "BibleEpubImportService", type: "code" });
    expect(hub?.properties).toMatchObject({
      community_name: "EPUB Bible Import",
      externalId: HUB_RAW_ID,
      importedDatasetId: sourceId,
      sourceId,
    });
    expect(String(hub?.properties?.location)).toMatch(/^src\/services\/BibleEpubImportService\.ts:L\d+$/);
    expect(parseImportedSceneId(String(hub?.id))).toEqual({ datasetId: sourceId, rawId: HUB_RAW_ID });
    const inferred = result.payload.links.filter((link) => link.properties?.inferred === true);
    expect(inferred).toHaveLength(123);
  });

  it("gives every node the same property keys (no merge contamination on ingest)", async () => {
    const { sourceId } = importSample();
    const { payload } = await run(sourceId, { kind: "load" });
    const keySets = new Set(payload.nodes.map((node) => Object.keys(node.properties ?? {}).sort().join(",")));
    expect(keySets.size).toBe(1);
  });

  it("lookup depth 1 brings the hub and its 21 neighbours", async () => {
    const { sourceId } = importSample();
    const result = await run(sourceId, {
      kind: "lookup",
      entity: { id: "", label: "BibleEpubImportService" },
      depth: 1,
      direction: "both",
      limit: 80,
    });
    expect(result.payload.nodes).toHaveLength(22);
    expect(result.payload.nodes.map((node) => node.id)).toContain(hubSceneId(sourceId));
  });

  it("lookup depth 0 is the node alone", async () => {
    const { sourceId } = importSample();
    const result = await run(sourceId, {
      kind: "lookup",
      entity: { id: HUB_RAW_ID, label: "BibleEpubImportService" },
      depth: 0,
      direction: "both",
      limit: 80,
    });
    expect(result.payload.nodes.map((node) => node.id)).toEqual([hubSceneId(sourceId)]);
  });

  it("expand follows one relation: the hub's 20 `method` links", async () => {
    const { sourceId } = importSample();
    const expand = (direction: "in" | "out") =>
      run(sourceId, {
        kind: "expand",
        anchor: { id: hubSceneId(sourceId), label: "BibleEpubImportService" },
        property: { id: "method", label: "method" },
        direction,
        limit: 80,
      });
    const out = await expand("out");
    expect(out.payload.nodes).toHaveLength(21);
    expect(out.payload.links).toHaveLength(20);
    expect(out.payload.links.every((link) => link.type === "method")).toBe(true);
    expect(out.payload.links.every((link) => link.source === hubSceneId(sourceId))).toBe(true);
    // The sample is undirected (`"directed": false`), so a link's stored direction is
    // arbitrary and "in" finds the same neighbours.
    expect((await expand("in")).payload.links).toHaveLength(20);
  });

  it("expand respects direction in a directed file", async () => {
    const { sourceId } = importedConnector.fileImport.importFile({
      name: "directed.json",
      text: JSON.stringify({
        directed: true,
        nodes: [{ id: "a" }, { id: "b" }],
        links: [{ source: "a", target: "b", relation: "calls" }],
      }),
    });
    const expand = (direction: "in" | "out") =>
      run(sourceId, {
        kind: "expand",
        anchor: { id: `${sourceId}:a`, label: "a" },
        property: { id: "calls", label: "calls" },
        direction,
        limit: 80,
      });
    expect((await expand("out")).payload.links).toHaveLength(1);
    expect((await expand("in")).payload.links).toHaveLength(0);
  });

  it("a match whose value only exists in another imported file fails clearly", async () => {
    const { sourceId } = importSample();
    importedConnector.fileImport.importFile({
      name: "tiny.json",
      text: JSON.stringify({
        nodes: [{ id: "x", file_type: "code", community: 0, community_name: "Core" }],
        links: [{ source: "x", target: "x", relation: "self" }],
      }),
    });
    const resolution = await importedConnector.resolveMatchTerms({
      type: "nodes",
      filters: [{ field: "community", value: "Core" }],
    });
    expect(resolution.unresolved).toEqual([]);
    await expect(
      run(sourceId, { kind: "match", type: resolution.type!, predicates: resolution.predicates, limit: 200 }),
    ).rejects.toThrow('"Core" is not in obsidian-library-linker.');
  });

  it("resolves match terms from the dataset's value index, not by scanning nodes", async () => {
    importSample();
    const dataset = useImportedDatasetStore.getState().datasets.values().next().value!;
    const withoutNodes = { ...dataset, payload: { nodes: [], links: [] } };
    const resolution = resolveImportedMatchTerms([withoutNodes], {
      type: "code",
      filters: [{ field: "community", value: "EPUB Bible Import" }, { field: "source_file", value: "version-bump.mjs" }],
    });
    expect(resolution.unresolved).toEqual([]);
    expect(resolution.predicates).toHaveLength(2);
  });

  it("path returns a connected chain between two nodes", async () => {
    const { sourceId } = importSample();
    const target = `${sourceId}:version_bump_mjs`;
    const load = await run(sourceId, { kind: "load" });
    // Pick a target that is actually reachable: a neighbour of a neighbour of the hub.
    const hubLinks = load.payload.links.filter((link) => link.source === hubSceneId(sourceId));
    const hop1 = String(hubLinks[0]!.target);
    const hop2Link = load.payload.links.find(
      (link) => link.source === hop1 && link.target !== hubSceneId(sourceId),
    );
    const reachable = hop2Link ? String(hop2Link.target) : hop1;
    const result = await run(sourceId, {
      kind: "path",
      sources: [{ id: hubSceneId(sourceId), label: "BibleEpubImportService" }],
      targets: [{ id: reachable, label: "target" }],
    });
    const ids = result.payload.nodes.map((node) => String(node.id));
    expect(ids[0]).toBe(hubSceneId(sourceId));
    expect(ids.at(-1)).toBe(reachable);
    expect(result.payload.links).toHaveLength(ids.length - 1);
    result.payload.links.forEach((link, index) => {
      const ends = new Set([String(link.source), String(link.target)]);
      expect(ends.has(ids[index]!) && ends.has(ids[index + 1]!)).toBe(true);
    });
    // `version-bump.mjs` has no links at all: an unreachable pair ends the way Wikidata's does,
    // with the shared "No path found" wording (#266), not a silent empty result.
    await expect(
      run(sourceId, {
        kind: "path",
        sources: [{ id: hubSceneId(sourceId), label: "hub" }],
        targets: [{ id: target, label: "version-bump.mjs" }],
      }),
    ).rejects.toThrow(/^No path found between .+ and version-bump\.mjs\.$/);
  });

  it("match on a community name returns its 28 nodes", async () => {
    const { sourceId } = importSample();
    const resolution = await importedConnector.resolveMatchTerms({
      type: "nodes",
      filters: [{ field: "community", value: "EPUB Bible Import" }],
    });
    expect(resolution.unresolved).toEqual([]);
    const result = await run(sourceId, {
      kind: "match",
      type: resolution.type!,
      predicates: resolution.predicates,
      limit: 200,
    });
    expect(result.payload.nodes).toHaveLength(28);
    expect(result.payload.nodes.every((node) => node.properties?.community_name === "EPUB Bible Import")).toBe(true);
  });

  it("match accepts the `field = \"value\"` spelling, a kind, and a numeric community id", async () => {
    const { sourceId } = importSample();
    const quoted = await importedConnector.resolveMatchTerms({
      type: "code",
      filters: [{ field: 'community = "EPUB Bible Import"', value: "" }],
    });
    expect(quoted.unresolved).toEqual([]);
    const codeOnly = await run(sourceId, { kind: "match", type: quoted.type!, predicates: quoted.predicates, limit: 200 });
    expect(codeOnly.payload.nodes.length).toBeGreaterThan(0);
    expect(codeOnly.payload.nodes.every((node) => node.type === "code")).toBe(true);

    const numeric = await importedConnector.resolveMatchTerms({
      type: "nodes",
      filters: [{ field: "community", value: "71", op: "=" }],
    });
    const byId = await run(sourceId, { kind: "match", type: numeric.type!, predicates: numeric.predicates, limit: 200 });
    expect(byId.payload.nodes.map((node) => node.properties?.externalId)).toContain("version_bump_mjs");
  });

  it("reports an unknown community or field as unresolved", async () => {
    importSample();
    const resolution = await importedConnector.resolveMatchTerms({
      type: "widgets",
      filters: [
        { field: "community", value: "No Such Community" },
        { field: "flavour", value: "sweet" },
      ],
    });
    expect(resolution.unresolved).toEqual([
      { role: "type", text: "widgets" },
      { role: "entity", text: "No Such Community" },
      { role: "property", text: "flavour" },
    ]);
  });

  it("fails clearly when the dataset is gone", async () => {
    const { sourceId } = importSample();
    useImportedDatasetStore.getState().remove(sourceId);
    expect(importedConnector.isSourceAvailable(sourceId)).toBe(false);
    await expect(run(sourceId, { kind: "load" })).rejects.toThrow(/no longer loaded/);
  });
});

describe("importedConnector identity and search", () => {
  it("owns only nodes stamped with an imported dataset id", async () => {
    const { sourceId } = importSample();
    const { payload } = await run(sourceId, { kind: "load" });
    const node = payload.nodes[0]!;
    expect(importedConnector.ownsNode({ ...node, id: String(node.id) } as BrainNodeAttributes)).toBe(true);
    expect(importedConnector.ownsNode({ id: "Q42", properties: { wikidataId: "Q42" } } as unknown as BrainNodeAttributes)).toBe(false);
  });

  it("resolves entities by label, with the exact id first", async () => {
    const { sourceId } = importSample();
    const byLabel = await importedConnector.resolveEntities({ query: "BibleEpubImportService" });
    expect(byLabel[0]).toMatchObject({ id: hubSceneId(sourceId), label: "BibleEpubImportService" });
    const byId = await importedConnector.resolveEntities({ query: hubSceneId(sourceId) });
    expect(byId[0]?.id).toBe(hubSceneId(sourceId));
  });

  it("searchEntities offers runnable lookup rows for the host dataset only", async () => {
    const { sourceId, sourceName } = importSample();
    const signal = new AbortController().signal;
    const rows = await importedConnector.searchEntities({ query: "BibleEpub", signal, source: { sourceId, sourceName } });
    expect(rows[0]?.label).toBe("BibleEpubImportService");
    expect(rows[0]?.commands[0]).toMatchObject({ family: "remote" });
    expect(await importedConnector.searchEntities({ query: "BibleEpub", signal })).toEqual([]);
  });
});
