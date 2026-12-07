import { beforeEach, describe, expect, it, vi } from "vitest";

import { runSceneRestore } from "./restoreScene";

import type { NamedQuery } from "@/entities/query/model/namedQuery";
import { LOOKUP_LIMIT_DEFAULT } from "@/entities/query/model/remoteQuery";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";

// Independent restore queries fetch concurrently but commit through one serial chain;
// this suite runs the real `runNamedQuery`, stubbing only fetch and commit, to observe both directly.

const fetchStarts: string[] = [];
const commitOrder: string[] = [];
const gates = new Map<string, () => void>();

vi.mock("@/entities/query/lib/remoteQueryExecutor", () => ({
  evictRemoteQueryCache: vi.fn(),
  executeRemoteQuery: vi.fn(
    async (descriptor: { id: string }) => {
      fetchStarts.push(descriptor.id);
      // Block the fetch until the test releases its gate, so both fetches are
      // provably in flight at once before either can commit.
      await new Promise<void>((resolve) => gates.set(descriptor.id, resolve));
      return {
        descriptor,
        payload: { nodes: [], links: [] },
        inSceneIds: new Set<string>(),
        materializableIds: new Set<string>(),
      };
    }
  ),
}));

// The brain commit seam `runNamedQuery` wraps in `funnelCommit`. Recording here
// (rather than at a mocked funnel) keeps the REAL funnel under test.
vi.mock("@/entities/source/sceneDataSourceStore", () => ({
  useSceneDataSourceStore: {
    getState: () => ({
      // Read by restore's session-source availability check; nothing attached here.
      attachedSources: new Map(),
      spawnSubgraph: async (_sourceId: string, subgraphId: string) => {
        commitOrder.push(subgraphId);
      },
    }),
  },
}));

vi.mock("@/entities/brain/store", () => ({
  useGraphStore: { getState: () => ({ brain: { topologyVersion: 0 } }) },
}));



/**
 * A restorable connector query: a remote `lookup` bound to `src-1`. The entity
 * (formerly `params.entityId`) and the 1-hop expansion (formerly the
 * `wikidata:expand` source string) are now typed on the operation.
 */
const connectorQuery = (id: string, entityId: string): NamedQuery => ({
  id,
  handle: id.replace(/[^a-z0-9]/gi, "").toLowerCase(),
  origin: "user",
  producer: {
    kind: "remote",
    plan: {
      kind: "remote",
      connectorId: "wikidata",
      sourceId: "src-1",
      sourceName: "Wikidata",
      operation: {
        kind: "lookup",
        entity: { id: entityId, label: entityId },
        depth: 1,
        direction: "both",
        limit: LOOKUP_LIMIT_DEFAULT,
      },
    },
  },
});

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

describe("runSceneRestore — fetch-parallel / commit-serial (L2)", () => {
  beforeEach(() => {
    fetchStarts.length = 0;
    commitOrder.length = 0;
    gates.clear();
    useNamedQueryStore.getState().clear();
  });

  it("issues independent fetches concurrently but commits them one-at-a-time in completion order", async () => {
    const qa = connectorQuery("wikidata:expand:Q1", "Q1");
    const qb = connectorQuery("wikidata:expand:Q2", "Q2");
    useNamedQueryStore.getState().setAll([qa, qb]);

    const done = runSceneRestore();
    await flush();

    // (1) Fetch overlap: both fetches started while both are still gated —
    // impossible under the old serial `for…of` (Q2 would wait for Q1's commit).
    expect([...fetchStarts].sort()).toEqual([qa.id, qb.id]);
    // (2) Commit-serial: no commit lands while fetches are still in flight.
    expect(commitOrder).toEqual([]);

    // Release B first: its commit funnels through immediately, alone.
    gates.get(qb.id)!();
    await flush();
    expect(commitOrder).toEqual([qb.id]);

    // Release A: its commit follows, still one-at-a-time, in completion order.
    gates.get(qa.id)!();
    await flush();
    await done;
    expect(commitOrder).toEqual([qb.id, qa.id]);
  });
});
