import { readFileSync } from "node:fs";

import { beforeEach, describe, expect, it } from "vitest";

import { applyEffectors, getFilterAttrs, resolveSource } from "./pipelineResolver";
import { clearPipelineCache, evaluatePipelineCached } from "./pipelineResolvers";

import { createGraphologyBrain, type GraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { parseCommandText } from "@/entities/query/command/text/parseCommandText";
import type { QueryTextContext } from "@/entities/query/command/text/queryTextTypes";
import { importedConnector } from "@/entities/query/lib/importedConnector";
import { useImportedDatasetStore } from "@/entities/query/lib/importedConnector/datasetStore";
import { all, filter, type PredicateOp } from "@/entities/query/model/derivedQuery";

// Node-property predicates: `[community_name = "EPUB Bible Import"]` reads a node's
// `properties` when no top-level attribute has that name. Exercised on the shipped
// Graphify sample (393 nodes, 28 in the "EPUB Bible Import" community).
const SAMPLE_TEXT = readFileSync(
  new URL("../../../../public/samples/obsidian-library-linker.graph.json", import.meta.url),
  "utf8",
);

const loadSampleBrain = async (): Promise<GraphologyBrain> => {
  useImportedDatasetStore.getState().clear();
  const source = importedConnector.fileImport.importFile({
    name: "obsidian-library-linker.graph.json",
    text: SAMPLE_TEXT,
  });
  const { payload } = await importedConnector.executeRemoteQuery({
    kind: "remote",
    connectorId: importedConnector.id,
    sourceId: source.sourceId,
    sourceName: source.sourceName,
    operation: { kind: "load" },
  });
  const brain = createGraphologyBrain();
  await brain.ingest(payload);
  return brain;
};

const matching = (brain: GraphologyBrain, attr: string, op: PredicateOp, value: string): Set<string> =>
  applyEffectors(brain, resolveSource(brain, all()), [filter(attr, op, value)]).nodes;

const EPUB = "EPUB Bible Import";

let brain: GraphologyBrain;

beforeEach(async () => {
  clearPipelineCache();
  brain = await loadSampleBrain();
});

describe("predicates on node properties (Graphify sample)", () => {
  it("[community_name = \"EPUB Bible Import\"] returns its 28 nodes", () => {
    expect(brain.graph.order).toBe(393);
    expect(matching(brain, "community_name", "=", EPUB).size).toBe(28);
  });

  it("[community = <id>] matches the same 28 by the numeric community id", () => {
    const [epubNode] = matching(brain, "community_name", "=", EPUB);
    const communityId = String(brain.graph.getNodeAttribute(epubNode!, "properties")?.community);
    expect(matching(brain, "community", "=", communityId).size).toBe(28);
    // Numeric comparison still applies to property values.
    expect(matching(brain, "community", ">", "1000").size).toBe(0);
  });

  it("[source_file ~ BibleEpub] substring-matches a property", () => {
    const hits = matching(brain, "source_file", "~", "BibleEpub");
    expect(hits.size).toBeGreaterThan(0);
    for (const id of hits) {
      expect(String(brain.graph.getNodeAttribute(id, "properties")?.source_file)).toContain("BibleEpub");
    }
  });

  it("works through the grammar: `highlight all [community_name = \"EPUB Bible Import\"]`", () => {
    const context: QueryTextContext = { knownKinds: [], entities: [], selectedNodeIds: [], selectedEdgeKeys: [] };
    const [row] = parseCommandText(`highlight all [community_name = "${EPUB}"]`, context);
    const command = row?.commands[0];
    expect(command?.family).toBe("traversal");
    const source = command?.family === "traversal" && command.kind === "applyEffect" ? command.source : undefined;
    expect(resolveSource(brain, source!).nodes.size).toBe(28);
  });
});

describe("name clashes and other connectors' nodes", () => {
  it("a top-level attribute wins over a property of the same name", () => {
    const b = createGraphologyBrain();
    b.mutate.addNode("n1", { id: "n1", label: "Top", type: "code", active: true, properties: { type: "shadowed", label: "Prop" } });
    expect(matching(b, "type", "=", "code")).toEqual(new Set(["n1"]));
    expect(matching(b, "type", "=", "shadowed").size).toBe(0);
    expect(matching(b, "label", "=", "Prop").size).toBe(0);
  });

  it("a Wikidata-shaped node is unaffected", () => {
    brain.mutate.addNode("demo-wikidata:Q42", {
      id: "demo-wikidata:Q42",
      label: "Douglas Adams",
      type: "human",
      active: true,
      // Top-level `sourceId` is the materialization's compound id; the property is the plain source.
      sourceId: "demo-wikidata:remote:q42",
      properties: { wikidataId: "Q42", sourceId: "demo-wikidata" },
    });
    expect(matching(brain, "community_name", "=", EPUB).has("demo-wikidata:Q42")).toBe(false);
    expect(matching(brain, "community_name", "=", EPUB).size).toBe(28);
    // Existing top-level reads behave exactly as before.
    expect(matching(brain, "label", "=", "Douglas Adams")).toEqual(new Set(["demo-wikidata:Q42"]));
    expect(matching(brain, "sourceId", "=", "demo-wikidata").has("demo-wikidata:Q42")).toBe(false);
    // Its own properties are now queryable too.
    expect(matching(brain, "wikidataId", "=", "Q42")).toEqual(new Set(["demo-wikidata:Q42"]));
  });
});

describe("cache invalidation", () => {
  it("a property predicate depends on `properties`, so the cached result follows property edits", () => {
    expect(getFilterAttrs(all(), [filter("community_name", "=", EPUB)])).toEqual(
      new Set(["community_name", "properties"]),
    );
    // Derived attributes don't read properties.
    expect(getFilterAttrs(all(), [filter("degree", ">", "3")])).toEqual(new Set(["edgeCount"]));

    expect(evaluatePipelineCached(brain, all(), [filter("community_name", "=", EPUB)]).nodes.size).toBe(28);
    let outsider = "";
    brain.graph.forEachNode((id, attrs) => {
      if (!outsider && attrs.properties?.community_name !== EPUB) outsider = id;
    });
    const properties = brain.graph.getNodeAttribute(outsider, "properties") ?? {};
    brain.mutate.updateNode(outsider, { properties: { ...properties, community_name: EPUB } });
    expect(evaluatePipelineCached(brain, all(), [filter("community_name", "=", EPUB)]).nodes.size).toBe(29);
  });
});

describe("scoped `properties` dependency", () => {
  /**
   * The real brain bumps `topologyVersion` on every non-paint edit, which already
   * invalidates every cached pipeline. This wrapper holds the topology version still so
   * only the per-attribute versions decide, which is what `getFilterAttrs` scopes.
   */
  const withFixedTopology = (real: GraphologyBrain) => {
    const handlers = new Map<string, Array<(payload: unknown) => void>>();
    const fake = {
      graph: real.graph,
      topologyVersion: 1,
      on: (event: string, handler: (payload: unknown) => void) => {
        handlers.set(event, [...(handlers.get(event) ?? []), handler]);
      },
    } as unknown as GraphologyBrain;
    const firePropertyEdit = () => {
      for (const handler of handlers.get("nodeAttributesUpdated") ?? []) {
        handler({ type: "merge", key: "any", data: { properties: {} } });
      }
    };
    return { fake, firePropertyEdit };
  };

  it("brain-schema attributes never depend on `properties`", () => {
    for (const attr of ["type", "label", "id", "tags", "sourceId", "active", "isCollapsed"]) {
      expect(getFilterAttrs(all(), [filter(attr, "=", "x")])).toEqual(new Set([attr]));
    }
  });

  it("a property edit does not invalidate a `[type = ...]` filter, but does a property filter", () => {
    const { fake, firePropertyEdit } = withFixedTopology(brain);
    const typeBefore = evaluatePipelineCached(fake, all(), [filter("type", "=", "code")]);
    const communityBefore = evaluatePipelineCached(fake, all(), [filter("community_name", "=", EPUB)]);
    firePropertyEdit();
    expect(evaluatePipelineCached(fake, all(), [filter("type", "=", "code")])).toBe(typeBefore);
    expect(evaluatePipelineCached(fake, all(), [filter("community_name", "=", EPUB)])).not.toBe(communityBefore);
  });

  it("a brain-schema attribute reads the top level only, never a same-named property", () => {
    const b = createGraphologyBrain();
    // No top-level `type` at all: the property must not stand in for the node's kind.
    b.mutate.addNode("n1", { id: "n1", label: "No kind", active: true, properties: { type: "code" } });
    expect(matching(b, "type", "=", "code").size).toBe(0);
  });
});

describe("non-scalar property values", () => {
  it("a nested object compares like a missing value; an array compares as its comma-joined text", () => {
    const b = createGraphologyBrain();
    b.mutate.addNode("n1", {
      id: "n1",
      label: "Nested",
      active: true,
      properties: { meta: { owner: "ana" }, aliases: ["alpha", "beta"] },
    });
    // Objects: never "[object Object]"; only `!=` matches, exactly as for an absent value.
    expect(matching(b, "meta", "=", "[object Object]").size).toBe(0);
    expect(matching(b, "meta", "~", "object").size).toBe(0);
    expect(matching(b, "meta", "!=", "anything")).toEqual(new Set(["n1"]));
    expect(matching(b, "missing", "!=", "anything")).toEqual(new Set(["n1"]));
    // Arrays: the same text top-level `tags` already compare as.
    expect(matching(b, "aliases", "=", "alpha,beta")).toEqual(new Set(["n1"]));
    expect(matching(b, "aliases", "~", "beta")).toEqual(new Set(["n1"]));
    expect(matching(b, "aliases", "=", "alpha").size).toBe(0);
  });
});
