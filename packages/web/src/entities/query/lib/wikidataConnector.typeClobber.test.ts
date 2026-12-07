/**
 * Regression tests for the Wikidata "Entity" type-clobber bug: `createNode` and the seed
 * builder used to emit truthy `type: "Entity"` when P31 didn't resolve, which clobbered a
 * node's previously-stored type on re-ingest. Fix: both now emit `type: undefined` instead.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { RemoteQueryPlan } from "@/entities/query/model/remoteQuery";
import { queryClient } from "@/shared/api/queryClient";

// Minimal mocks (same pattern as structuralQueryExecutor.test.ts)

const hasNode = vi.fn();
const getNodeAttributes = vi.fn();
const spawnSubgraph = vi.fn();
let attachedSources = new Map<string, unknown>();


vi.mock("@/entities/brain/store", () => ({
  useGraphStore: {
    getState: () => ({ brain: { graph: { hasNode, getNodeAttributes } } }),
  },
}));

vi.mock("@/entities/source/sceneDataSourceStore", () => ({
  useSceneDataSourceStore: { getState: () => ({ spawnSubgraph, attachedSources }) },
}));

import "@/entities/query/lib/connectors";
// eslint-disable-next-line import/order -- must import after the vi.mock calls above
import { wikidataConnector } from "./wikidataConnector";

const WD_UUID = "type-clobber-test-uuid-1234";

const remotePlan = (operation: RemoteQueryPlan["operation"]): RemoteQueryPlan => ({
  kind: "remote",
  connectorId: "wikidata",
  sourceId: WD_UUID,
  sourceName: "Wikidata Explorer",
  operation,
});

/** The seed payload is reached as a depth-0 `lookup`, returning the root and nothing else. */
const seedPlan = (entityId: string): RemoteQueryPlan =>
  remotePlan({
    kind: "lookup",
    entity: { id: entityId, label: entityId },
    depth: 0,
    direction: "both",
    limit: 80,
  });

const pathPlan = (sources: string[], targets: string[]): RemoteQueryPlan =>
  remotePlan({
    kind: "path",
    sources: sources.map((id) => ({ id, label: id })),
    targets: targets.map((id) => ({ id, label: id })),
  });

describe("Wikidata type-clobber regression", () => {
  beforeEach(() => {
    hasNode.mockReset();
    getNodeAttributes.mockReset();
    spawnSubgraph.mockReset();
    attachedSources = new Map();
    attachedSources.set(WD_UUID, {
      connectorId: "wikidata",
      sourceName: "Wikidata Explorer",
    });
    vi.unstubAllGlobals();
  });

  afterEach(() => {
    queryClient.clear();
  });

  it("seed payload emits type:undefined (not 'Entity') when no P31 claims are present", async () => {
    hasNode.mockReturnValue(false);
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        entities: {
          Q9999: {
            labels: { en: { value: "Some Entity" } },
            descriptions: {},
            sitelinks: {},
            // No claims — P31 is absent
          },
        },
      }),
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await wikidataConnector.executeRemoteQuery(seedPlan("Q9999"));

    const node = result.payload.nodes[0]!;
    // Must NOT be the literal string "Entity" — that string clobbers stored types
    expect(node.type).not.toBe("Entity");
    // Must be undefined so ingestBase preserves existing?.type on re-ingest
    expect(node.type).toBeUndefined();
  });

  it("seed payload emits the resolved P31 label as type when claims are present", async () => {
    hasNode.mockReturnValue(false);
    const fetchMock = vi.fn(async (url: string) => {
      // First call: wbgetentities with claims
      if (url.includes("claims")) {
        return {
          ok: true,
          json: async () => ({
            entities: {
              Q42: {
                labels: { en: { value: "Douglas Adams" } },
                descriptions: { en: { value: "English author" } },
                sitelinks: {},
                claims: {
                  P31: [{
                    mainsnak: { datavalue: { value: { id: "Q5" } } },
                  }],
                },
              },
            },
          }),
        } as unknown as Response;
      }
      // Second call: resolvePathLabels for the P31 QIDs (wbgetentities with labels only)
      return {
        ok: true,
        json: async () => ({
          entities: {
            Q5: { labels: { en: { value: "human" } } },
          },
        }),
      } as unknown as Response;
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await wikidataConnector.executeRemoteQuery(seedPlan("Q42"));

    const node = result.payload.nodes[0]!;
    expect(node.type).toBe("human");
    expect(node.properties?.instanceOf).toEqual(["human"]);
  });

  it("path nodes emit type:undefined (not 'Entity') when P31 instance-of doesn't resolve", async () => {
    hasNode.mockReturnValue(false);
    const ENTITY = "http://www.wikidata.org/entity/";

    // A simple path Q1 → Q2 with no instance labels in the SPARQL response
    const fetchMock = vi.fn(async (url: string) => {
      const decodedUrl = decodeURIComponent(url);

      // Label resolution (wbgetentities)
      if (url.includes("wbgetentities") || url.includes("action=wbgetentities")) {
        const ids = [...url.matchAll(/(Q\d+|P\d+)/g)].map((m) => m[1]!);
        const entityMap: Record<string, { labels: { en: { value: string } } }> = {
          Q1: { labels: { en: { value: "Universe" } } },
          Q2: { labels: { en: { value: "Earth" } } },
          P17: { labels: { en: { value: "country" } } },
        };
        const entities: Record<string, unknown> = {};
        for (const id of new Set(ids)) {
          if (entityMap[id]) entities[id] = entityMap[id];
        }
        return { ok: true, json: async () => ({ entities }) } as unknown as Response;
      }

      // P31 instance-of query — returns no rows (no instance labels)
      if (decodedUrl.includes("?itemInstanceLabel")) {
        return {
          ok: true,
          json: async () => ({ results: { bindings: [] } }),
        } as unknown as Response;
      }

      // BFS frontier queries
      const froms = new Set(
        [...url.matchAll(/wd%3A(Q\d+)|wd:(Q\d+)/g)].map((m) => m[1] ?? m[2]!)
      );
      const bindings: Array<Record<string, { value: string }>> = [];
      if (froms.has("Q1") || froms.has("Q2")) {
        bindings.push({
          from: { value: ENTITY + "Q1" },
          neighbor: { value: ENTITY + "Q2" },
          pd: { value: ENTITY + "P17" },
          dir: { value: "out" },
        });
      }
      return { ok: true, json: async () => ({ results: { bindings } }) } as unknown as Response;
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await wikidataConnector.executeRemoteQuery(pathPlan(["Q1"], ["Q2"]));

    for (const node of result.payload.nodes) {
      // None of the path nodes should have the literal "Entity" type stored
      expect(node.type).not.toBe("Entity");
    }
  });

  it("path resolves from a multi-source set to a single target", async () => {
    hasNode.mockReturnValue(false);
    const ENTITY = "http://www.wikidata.org/entity/";

    // Graph: Q1 --P17--> Q4, plus edgeless extra source Q99. bwd [Q4] is smaller than
    // fwd [Q1,Q99], so it expands first and meets Q1 via the in-edge.
    const fetchMock = vi.fn(async (url: string) => {
      const decodedUrl = decodeURIComponent(url);

      if (url.includes("wbgetentities") || url.includes("action=wbgetentities")) {
        const ids = [...url.matchAll(/(Q\d+|P\d+)/g)].map((m) => m[1]!);
        const entityMap: Record<string, { labels: { en: { value: string } } }> = {
          Q1: { labels: { en: { value: "Universe" } } },
          Q4: { labels: { en: { value: "Solar System" } } },
          P17: { labels: { en: { value: "country" } } },
        };
        const entities: Record<string, unknown> = {};
        for (const id of new Set(ids)) {
          if (entityMap[id]) entities[id] = entityMap[id];
        }
        return { ok: true, json: async () => ({ entities }) } as unknown as Response;
      }

      if (decodedUrl.includes("?itemInstanceLabel")) {
        return {
          ok: true,
          json: async () => ({ results: { bindings: [] } }),
        } as unknown as Response;
      }

      // BFS frontier expansion — return neighbors for whatever QIDs are in the query.
      const froms = new Set(
        [...url.matchAll(/wd%3A(Q\d+)|wd:(Q\d+)/g)].map((m) => m[1] ?? m[2]!)
      );
      const bindings: Array<Record<string, { value: string }>> = [];
      // When expanding from Q4 (backward), return Q1 as neighbor via in-edge
      if (froms.has("Q4")) {
        bindings.push({
          from: { value: ENTITY + "Q4" },
          neighbor: { value: ENTITY + "Q1" },
          pd: { value: ENTITY + "P17" },
          dir: { value: "in" },
        });
      }
      // When expanding from Q1 (forward), return Q4 as neighbor
      if (froms.has("Q1")) {
        bindings.push({
          from: { value: ENTITY + "Q1" },
          neighbor: { value: ENTITY + "Q4" },
          pd: { value: ENTITY + "P17" },
          dir: { value: "out" },
        });
      }
      return { ok: true, json: async () => ({ results: { bindings } }) } as unknown as Response;
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await wikidataConnector.executeRemoteQuery(
      pathPlan(["Q1", "Q99"], ["Q4"])
    );

    // Should produce a valid path with at least 2 nodes
    expect(result.payload.nodes.length).toBeGreaterThanOrEqual(2);
    // Should include Q1 and Q4
    const nodeIds = result.payload.nodes.map((n) => n.properties?.wikidataId);
    expect(nodeIds).toContain("Q1");
    expect(nodeIds).toContain("Q4");
  });

  it("path throws when every source term fails to resolve to a QID", async () => {
    hasNode.mockReturnValue(false);

    await expect(
      wikidataConnector.executeRemoteQuery(pathPlan(["not-a-qid", "also-bad"], ["Q4"]))
    ).rejects.toThrow("Wikidata path query requires at least one source and one target QID.");
  });

  it("path throws when both endpoint sets are empty", async () => {
    hasNode.mockReturnValue(false);

    await expect(wikidataConnector.executeRemoteQuery(pathPlan([], []))).rejects.toThrow(
      "Wikidata path query requires at least one source and one target QID."
    );
  });

  it("re-ingesting a node with no P31 does NOT clobber a previously-stored type (no-clobber guarantee)", async () => {
    // Verifies the connector side of the contract: both payloads for the same node id
    // must emit type:undefined when P31 is absent, so ingestBase's `input.type ?? existing?.type`
    // falls through and preserves the prior value.
    hasNode.mockReturnValue(false);

    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        entities: {
          Q99: {
            labels: { en: { value: "Test Node" } },
            descriptions: {},
            sitelinks: {},
            // No P31 claims
          },
        },
      }),
    });
    vi.stubGlobal("fetch", fetchMock);

    const result1 = await wikidataConnector.executeRemoteQuery(seedPlan("Q99"));
    expect(result1.payload.nodes[0]!.type).toBeUndefined();

    // Same entity re-materialized without P31 resolution.
    const result2 = await wikidataConnector.executeRemoteQuery(seedPlan("Q99"));
    expect(result2.payload.nodes[0]!.type).toBeUndefined();

    // The critical invariant: no "Entity" string in either payload.
    expect(result1.payload.nodes[0]!.type).not.toBe("Entity");
    expect(result2.payload.nodes[0]!.type).not.toBe("Entity");
  });
});
