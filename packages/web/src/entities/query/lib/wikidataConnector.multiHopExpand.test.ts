/**
 * `<entity> +N` expand honours depth via iterative deepening (BFS). Pins the multi-hop
 * behaviour: `+1` is a single unchanged hop; `+2` feeds hop-1 neighbours back as the hop-2
 * frontier with per-center links; cycles terminate; a total-node cap bounds the frontier.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { RemoteQueryPlan } from "@/entities/query/model/remoteQuery"; // eslint-disable-line import/order -- imports are split by vi.mock() hoisted setup; reordering across the mocks would break the mocks-before-subject test structure.


// The neighbour-row loader is the multi-hop building block — mock it to a known
// 2-level neighbourhood so the hop loop is exercised without touching WDQS.
vi.mock("./wikidataConnector/expandBatch", () => ({
  loadExpandRows: vi.fn(),
}));

// A lookup always fetches its root as well. Stub only that builder so these
// tests stay about the hop loop; the root's own fetch is covered elsewhere.
vi.mock("./wikidataConnector/payload", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./wikidataConnector/payload")>()),
  buildSeedPayload: vi.fn(),
}));


vi.mock("@/entities/brain/store", () => ({
  useGraphStore: {
    getState: () => ({ brain: { graph: { hasNode: vi.fn(), getNodeAttributes: vi.fn() } } }),
  },
}));

vi.mock("@/entities/source/sceneDataSourceStore", () => ({
  useSceneDataSourceStore: {
    getState: () => ({ spawnSubgraph: vi.fn(), attachedSources: new Map() }),
  },
}));

import "@/entities/query/lib/connectors";
 
import { wikidataConnector } from "./wikidataConnector";
import { loadExpandRows } from "./wikidataConnector/expandBatch";
import { MAX_EXPAND_EDGES, MAX_EXPAND_NODES } from "./wikidataConnector/expandIntent";
import { buildSeedPayload } from "./wikidataConnector/payload";
import { WIKIDATA_ENTITY_PREFIX } from "./wikidataConnector/sparql";
import type { SparqlRow } from "./wikidataConnector/sparql";

import { queryClient } from "@/shared/api/queryClient";


const uri = (id: string) => `${WIKIDATA_ENTITY_PREFIX}${id}`;

/** One flat neighbour row (post-`simplifyBindings` shape) for center → neighbor. */
const row = (item: string, neighbor: string): SparqlRow => ({
  item: uri(item),
  neighbor: uri(neighbor),
  neighborLabel: `Label ${neighbor}`,
  prop: uri("P31"),
  propLabel: "instance of",
  direction: "out",
});

const loadMock = vi.mocked(loadExpandRows);
const seedMock = vi.mocked(buildSeedPayload);

const SOURCE = "wd-multi-hop-test";

/** The root node a lookup always contributes, independent of the hop loop. */
const rootId = (entityId: string) => `${SOURCE}:${entityId}`;

/** `<entity> +N` as it now reaches the connector: one `lookup` plan at depth N. */
const expandPlan = (entityId: string, depth: 0 | 1 | 2): RemoteQueryPlan => ({
  kind: "remote",
  connectorId: "wikidata",
  sourceId: SOURCE,
  sourceName: "Wikidata",
  operation: {
    kind: "lookup",
    entity: { id: entityId, label: entityId },
    depth,
    direction: "both",
    limit: 80,
  },
});

const nodeIds = (payload: { nodes: Array<{ id: string | null }> }) =>
  new Set(payload.nodes.map((n) => String(n.id)));

/** Payload nodes the HOP LOOP emitted — i.e. excluding the lookup's own root. */
const expandedNodes = (
  payload: { nodes: Array<{ id: string | null }> },
  entityId: string
) => payload.nodes.filter((n) => String(n.id) !== rootId(entityId));

beforeEach(() => {
  loadMock.mockReset();
  seedMock.mockReset().mockImplementation((async (entityId: string) => ({
    nodes: [{ id: rootId(entityId), label: entityId, properties: { wikidataId: entityId } }],
    links: [],
  })) as never);
});
afterEach(() => {
  queryClient.clear();
});

describe("Wikidata `+N` multi-hop expand", () => {
  it("`+1` fetches exactly one hop (only the root is expanded)", async () => {
    loadMock.mockImplementation(async (qid: string) =>
      qid === "Q1" ? [row("Q1", "Q2"), row("Q1", "Q3")] : []
    );

    const result = await wikidataConnector.executeRemoteQuery(expandPlan("Q1", 1));

    expect(loadMock).toHaveBeenCalledTimes(1);
    expect(loadMock).toHaveBeenCalledWith("Q1", expect.any(Number), "both");
    const ids = nodeIds(result.payload);
    expect(ids).toContain(`${SOURCE}:Q2`);
    expect(ids).toContain(`${SOURCE}:Q3`);
    // No distance-2 node — hop 2 never ran.
    expect(ids.has(`${SOURCE}:Q4`)).toBe(false);
  });

  it("`+2` feeds hop-1 neighbours back and surfaces distance-2 nodes", async () => {
    // Q1 → {Q2, Q3};  Q2 → {Q4, Q1(back-edge)};  Q3 → {Q5, Q2(sibling cycle)}
    loadMock.mockImplementation(async (qid: string) => {
      if (qid === "Q1") return [row("Q1", "Q2"), row("Q1", "Q3")];
      if (qid === "Q2") return [row("Q2", "Q4"), row("Q2", "Q1")];
      if (qid === "Q3") return [row("Q3", "Q5"), row("Q3", "Q2")];
      return [];
    });

    const result = await wikidataConnector.executeRemoteQuery(expandPlan("Q1", 2));

    // Frontier fed back: hop-1 neighbours Q2 and Q3 were expanded.
    const called = loadMock.mock.calls.map((c) => c[0]);
    expect(called).toContain("Q2");
    expect(called).toContain("Q3");
    // Cycle termination: Q1 is expanded exactly once despite the Q2→Q1 back-edge.
    expect(called.filter((q) => q === "Q1")).toHaveLength(1);
    // Depth stops at 2: distance-3 nodes (Q4/Q5's neighbours) never expanded.
    expect(called).not.toContain("Q4");
    expect(called).not.toContain("Q5");

    const ids = nodeIds(result.payload);
    expect(ids).toContain(`${SOURCE}:Q4`); // distance-2 node present
    expect(ids).toContain(`${SOURCE}:Q5`); // distance-2 node present

    // Links connect each frontier node to ITS neighbours (not all to the root):
    // the Q2→Q4 edge must originate at Q2, not Q1.
    const q4Link = result.payload.links.find((l) => l.target === `${SOURCE}:Q4`);
    expect(q4Link?.source).toBe(`${SOURCE}:Q2`);
  });

  it("bounds the EMITTED node set with a total-node cap so `+2` can't explode", async () => {
    // Hop 2 fans a modest hop-1 frontier into ~centers×perCenter nodes; the cap must
    // bound the emitted payload, not just the discarded next-hop frontier.
    const HOP1_CENTERS = 30;
    const PER_CENTER = 50; // uncapped hop-2 would emit ~30×50 = 1500 distinct nodes
    loadMock.mockImplementation(async (qid: string) => {
      if (qid === "Q1") {
        return Array.from({ length: HOP1_CENTERS }, (_, i) => row("Q1", `Q${2000 + i}`));
      }
      // Every hop-1 center returns its own fresh, distinct QID neighbourhood
      // (numeric ranges spaced by 1000 > PER_CENTER, so no two centers collide).
      const base = Number(qid.slice(1)) * 1000;
      return Array.from({ length: PER_CENTER }, (_, i) => row(qid, `Q${base + i}`));
    });

    const result = await wikidataConnector.executeRemoteQuery(expandPlan("Q1", 2));

    // The cap bounds what the HOP LOOP emits; the lookup's root is fetched
    // separately and is not subject to it, so measure the expansion alone.
    const count = expandedNodes(result.payload, "Q1").length;
    // The cap bit during hop 2 (past the hop-1 frontier), not before it.
    expect(count).toBeGreaterThan(HOP1_CENTERS);
    // Emitted node count is O(cap), NOT O(limit²): bounded by ~MAX_EXPAND_NODES,
    // far below the ~1500 an uncapped hop-2 would emit.
    expect(count).toBeLessThanOrEqual(MAX_EXPAND_NODES);
    expect(count).toBeLessThan(HOP1_CENTERS * (1 + PER_CENTER));
  });

  it("bounds the EMITTED link/edge set with a total-edge cap, without dangling edges", async () => {
    // Isolates the edge cap from the node cap above: every hop-1 center fans out to the
    // same small shared neighbourhood, so the node union stays tiny while the row/link
    // count explodes, a case the node cap alone does not bound.
    const SHARED_COUNT = 10; // distinct hop-2 neighbours reused by every hop-1 center
    const HOP1_CENTERS = Math.min(
      Math.ceil(MAX_EXPAND_EDGES / SHARED_COUNT) + 20, // comfortably exceeds the edge cap
      MAX_EXPAND_NODES - SHARED_COUNT - 5 // stay well clear of the node cap
    );
    const hop1Id = (i: number) => `Q${5000 + i}`;
    const sharedId = (i: number) => `Q${9000 + i}`;

    loadMock.mockImplementation(async (qid: string) => {
      if (qid === "Q1") {
        return Array.from({ length: HOP1_CENTERS }, (_, i) => row("Q1", hop1Id(i)));
      }
      const hopIndex = Array.from({ length: HOP1_CENTERS }, (_, i) => i).find(
        (i) => hop1Id(i) === qid
      );
      if (hopIndex !== undefined) {
        // Every hop-1 center links to the SAME shared neighbours — these rows
        // never grow the node union past SHARED_COUNT, but each is still a
        // distinct row/link that must count against the edge cap.
        return Array.from({ length: SHARED_COUNT }, (_, i) => row(qid, sharedId(i)));
      }
      return [];
    });

    const result = await wikidataConnector.executeRemoteQuery(expandPlan("Q1", 2));

    const uncappedEdgeCount = HOP1_CENTERS + HOP1_CENTERS * SHARED_COUNT;
    expect(uncappedEdgeCount).toBeGreaterThan(MAX_EXPAND_EDGES);

    // The edge cap actually bit (didn't just happen to under-run).
    expect(result.payload.links.length).toBeLessThan(uncappedEdgeCount);
    expect(result.payload.links.length).toBeLessThanOrEqual(MAX_EXPAND_EDGES);

    // The node union stayed small — proof this is the EDGE cap, not the node cap.
    expect(expandedNodes(result.payload, "Q1").length).toBeLessThan(MAX_EXPAND_NODES);

    // No dangling edge: every link endpoint is an emitted node. The root counts
    // because the lookup emits it as part of the same payload.
    const emittedIds = nodeIds(result.payload);
    expect(emittedIds).toContain(rootId("Q1"));
    for (const link of result.payload.links) {
      expect(emittedIds.has(String(link.source))).toBe(true);
      expect(emittedIds.has(String(link.target))).toBe(true);
    }
  });
});
