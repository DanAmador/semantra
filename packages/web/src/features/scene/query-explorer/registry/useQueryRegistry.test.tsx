// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import "@/entities/query/lib/connectors";
import { useQueryRegistry } from "./useQueryRegistry";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store/graphStore";
import { setLiveGrouping } from "@/entities/query/command/groupingCommands";
import { byId, pathThrough } from "@/entities/query/model/derivedQuery";
import { LIVE_GROUPING_ID } from "@/entities/query/model/liveGrouping";
import type { NamedQuery } from "@/entities/query/model/namedQuery";
import { LOOKUP_LIMIT_DEFAULT } from "@/entities/query/model/remoteQuery";
import { datasetAnchorSinkDescriptorId, SEMANTIC_QUERY_SOURCE } from "@/entities/query/model/semanticQuery";
import { semanticSinkQueryResultId } from "@/entities/query/model/sinkResultId";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useQueryRunStore } from "@/entities/query/store/queryRunStore";
import { useSemanticQueryResultStore } from "@/entities/query/store/semanticQueryResultStore";

describe("useQueryRegistry — restored structural controls", () => {
  beforeEach(() => {
    useNamedQueryStore.getState().clear();
    useQueryRunStore.setState({ runningHandles: {} });
  });

  afterEach(cleanup);

  it("renders a disabled restored connector query as disabled and toggleable while idle", () => {
    const query: NamedQuery = {
      id: "wikidata:seed:bread",
      handle: "seedbread",
      label: "Seed bread",
      enabled: false,
      producer: {
        kind: "remote",
        plan: {
          kind: "remote",
          connectorId: "wikidata",
          sourceId: "wikidata:seed:bread",
          sourceName: "Wikidata",
          operation: {
            kind: "lookup",
            entity: { id: "Q7802", label: "Bread" },
            depth: 0,
            direction: "both",
            limit: LOOKUP_LIMIT_DEFAULT,
          },
        },
      },
    };
    useNamedQueryStore.getState().upsert(query);

    const { result } = renderHook(() => useQueryRegistry());
    const row = result.current.find((item) => item.id === query.id);

    expect(row).toMatchObject({
      type: "structural",
      status: "idle",
      enabled: false,
      canToggleEnabled: true,
    });
  });

  // A remote producer lands in the structural lane, badged by its typed `operation.kind`;
  // `labelsEnabled` still mints its own separate appearance row.
  it("badges a labeled connector query by its operation kind alongside its label row", () => {
    const query: NamedQuery = {
      id: "wikidata:seed:bread",
      handle: "seedbread",
      labelsEnabled: true,
      producer: {
        kind: "remote",
        plan: {
          kind: "remote",
          connectorId: "wikidata",
          sourceId: "wikidata:seed:bread",
          sourceName: "Wikidata",
          operation: {
            kind: "lookup",
            entity: { id: "Q7802", label: "Bread" },
            depth: 0,
            direction: "both",
            limit: LOOKUP_LIMIT_DEFAULT,
          },
        },
      },
    };
    useNamedQueryStore.getState().upsert(query);

    const { result } = renderHook(() => useQueryRegistry());

    expect(result.current.filter((item) => item.id === query.id)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: "structural", badge: "lookup" }),
        expect.objectContaining({ type: "appearance", badge: "label" }),
      ]),
    );
  });

  it("shows the expand payload count, not its seed prerequisite, for a legacy compound", () => {
    const query: NamedQuery = {
      id: "wikidata:expand:Q42",
      handle: "expandq42",
      producer: {
        kind: "compound",
        op: "union",
        children: [
          {
            id: "wikidata:seed:Q42",
            handle: "seedq42",
            producer: {
              kind: "remote",
              plan: {
                kind: "remote",
                connectorId: "wikidata",
                sourceId: "wikidata-source",
                sourceName: "Wikidata",
                operation: {
                  kind: "lookup",
                  entity: { id: "Q42", label: "Douglas Adams" },
                  depth: 0,
                  direction: "both",
                  limit: LOOKUP_LIMIT_DEFAULT,
                },
              },
            },
          },
          {
            // Pre-scoped shape: this collision routed the expand payload to
            // the parent status instead of the child status.
            id: "wikidata:expand:Q42",
            handle: "expandleafq42",
            producer: {
              kind: "remote",
              plan: {
                kind: "remote",
                connectorId: "wikidata",
                sourceId: "wikidata-source",
                sourceName: "Wikidata",
                operation: {
                  kind: "lookup",
                  entity: { id: "Q42", label: "Douglas Adams" },
                  depth: 1,
                  direction: "both",
                  limit: LOOKUP_LIMIT_DEFAULT,
                },
              },
            },
          },
        ],
      },
    };
    useNamedQueryStore.getState().upsert(query);
    useNamedQueryStore.getState().setStatus("expandq42", {
      enabled: true,
      materializations: [{
        sourceId: "wikidata-source",
        payload: {
          nodes: [
            { id: "neighbor-1", label: "Neighbor 1", type: "Entity" },
            { id: "neighbor-2", label: "Neighbor 2", type: "Entity" },
          ],
          links: [],
        },
      }],
    });

    const { result } = renderHook(() => useQueryRegistry());
    expect(result.current.find((item) => item.id === query.id)).toMatchObject({
      count: 2,
      nodeIds: ["neighbor-1", "neighbor-2"],
    });
  });
});

describe("useQueryRegistry: a Grouping line (#123)", () => {
  beforeEach(() => {
    useNamedQueryStore.getState().clear();
    useQueryRunStore.setState({ runningHandles: {} });
  });

  afterEach(cleanup);

  // Ticket 072: a listed Grouping line is a frozen copy of the Group by. It draws nothing, so it has
  // no switch; the Panel lists it as its own row (the bar's FrozenGroupingLine), never under the
  // Scene's automatic queries.
  it("prints a frozen copy's group by text and marks it as a copy, with no switch", () => {
    const query: NamedQuery = {
      id: "grouping:g1",
      handle: "groupfolder",
      label: "group by folder",
      origin: "user",
      producer: {
        kind: "grouping",
        keys: [{ kind: "folder" }, { kind: "field", field: "community" }],
        arrange: false,
        outline: false,
      },
    };
    useNamedQueryStore.getState().upsert(query);

    const { result } = renderHook(() => useQueryRegistry());
    expect(result.current.find((item) => item.id === query.id)).toMatchObject({
      type: "named",
      badge: "group by",
      summary: "group by folder then community",
      // The copy itself, so the Panel renders its row without looking it up again.
      frozenCopy: expect.objectContaining({ id: query.id, producer: expect.objectContaining({ kind: "grouping" }) }),
      canToggleEnabled: false,
      system: false,
    });
  });

  it("does not mark the live Group by as a copy: it is one of the Scene's automatic queries", () => {
    setLiveGrouping({ keys: [{ kind: "folder" }] });
    const { result } = renderHook(() => useQueryRegistry());
    const live = result.current.find((item) => item.id === LIVE_GROUPING_ID);
    expect(live?.frozenCopy).toBeFalsy();
    expect(live?.system).toBe(true);
  });
});

describe("useQueryRegistry: path queries (#239)", () => {
  beforeEach(() => {
    useNamedQueryStore.getState().clear();
    useQueryRunStore.setState({ runningHandles: {} });
    useGraphStore.setState({ brain: createGraphologyBrain() });
  });

  afterEach(cleanup);

  it("reports 'No route on the graph' when a path query has 0 edges", () => {
    const brain = createGraphologyBrain();
    brain.mutate.addNode("n1", { id: "n1", label: "Node 1" });
    brain.mutate.addNode("n2", { id: "n2", label: "Node 2" });
    useGraphStore.setState({ brain });

    const query: NamedQuery = {
      id: "path:1",
      handle: "path1",
      label: "Path: Node 1 → Node 2",
      action: "highlight",
      producer: {
        kind: "pipeline",
        source: pathThrough([byId(["n1"]), byId(["n2"])]),
        effectors: [],
      },
    };
    useNamedQueryStore.getState().upsert(query);

    const { result } = renderHook(() => useQueryRegistry());
    const row = result.current.find((item) => item.id === query.id);
    expect(row).toBeDefined();
    expect(row?.summary).toBe("No route on the graph");
    expect(row?.edgeCount).toBe(0);
    expect(row?.fetchOffer).toBeUndefined();
  });

  it("attaches fetchOffer when 0-edge path endpoints belong to a path-capable connector", () => {
    const brain = createGraphologyBrain();
    brain.mutate.addNode("n1", {
      id: "n1",
      label: "Node 1",
      properties: { wikidataId: "Q1", sourceId: "src-1" },
    });
    brain.mutate.addNode("n2", {
      id: "n2",
      label: "Node 2",
      properties: { wikidataId: "Q2", sourceId: "src-1" },
    });
    useGraphStore.setState({ brain });

    const query: NamedQuery = {
      id: "path:1",
      handle: "path1",
      label: "Path: Node 1 → Node 2",
      action: "highlight",
      producer: {
        kind: "pipeline",
        source: pathThrough([byId(["n1"]), byId(["n2"])]),
        effectors: [],
      },
    };
    useNamedQueryStore.getState().upsert(query);

    const { result } = renderHook(() => useQueryRegistry());
    const row = result.current.find((item) => item.id === query.id);
    expect(row).toBeDefined();
    expect(row?.summary).toBe("No route on the graph");
    expect(row?.fetchOffer).toMatchObject({
      label: "Find the path in Wikidata",
      sourceId: "src-1",
      command: {
        family: "remote",
        proposal: {
          plan: {
            kind: "remote",
            connectorId: "wikidata",
            operation: {
              kind: "path",
              sources: [{ id: "n1", label: "Node 1" }],
              targets: [{ id: "n2", label: "Node 2" }],
            },
          },
        },
      },
    });
  });

  it("displays normal summary and edgeCount when path has route edges", () => {
    const brain = createGraphologyBrain();
    brain.mutate.addNode("n1", { id: "n1", label: "Node 1" });
    brain.mutate.addNode("n2", { id: "n2", label: "Node 2" });
    brain.mutate.addEdge("e1", "n1", "n2", { id: "e1", source: "n1", target: "n2" });
    useGraphStore.setState({ brain });

    const query: NamedQuery = {
      id: "path:1",
      handle: "path1",
      label: "Path: Node 1 → Node 2",
      action: "highlight",
      producer: {
        kind: "pipeline",
        source: pathThrough([byId(["n1"]), byId(["n2"])]),
        effectors: [],
      },
    };
    useNamedQueryStore.getState().upsert(query);

    const { result } = renderHook(() => useQueryRegistry());
    const row = result.current.find((item) => item.id === query.id);
    expect(row).toBeDefined();
    expect(row?.summary).not.toBe("No route on the graph");
    expect(row?.edgeCount).toBe(1);
    expect(row?.fetchOffer).toBeUndefined();
  });
});

describe("useQueryRegistry — a similarity search scored after the list was drawn", () => {
  afterEach(() => {
    cleanup();
    useSemanticQueryResultStore.getState().clear();
    useNamedQueryStore.getState().clear();
  });

  it("lists the matched notes once their scores arrive", () => {
    const id = datasetAnchorSinkDescriptorId("vault:Tomatoes.md");
    useNamedQueryStore.getState().upsert({
      id,
      handle: "similar-to-tomatoes",
      resultId: semanticSinkQueryResultId(id),
      action: "attract",
      enabled: true,
      producer: { kind: "sink", text: "Tomatoes", threshold01: 0, limit: 9, scope: "attached-scene" },
    });
    const { result } = renderHook(() => useQueryRegistry());
    const counts = () => result.current.filter((item) => item.id === id).map((item) => item.count);
    expect(counts()).not.toHaveLength(0);
    expect(counts().every((count) => count === 0)).toBe(true);

    act(() => {
      const results = useSemanticQueryResultStore.getState();
      results.upsertDescriptor({ id, source: SEMANTIC_QUERY_SOURCE, params: { queryText: "Tomatoes", sinkId: id } });
      results.setRows(id, [{ nodeId: "vault:Soil.md", score: 0.9, passesThreshold: true } as never], []);
    });

    expect(counts().every((count) => count === 1)).toBe(true);
  });
});
