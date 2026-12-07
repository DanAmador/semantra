/**
 * Intra-operation parallelism proof for the `wikidata:path` label phase: `resolvePathLabels`
 * and `resolvePathInstanceLabels` run under one `Promise.all`. Gates both fetches (never
 * resolving until released) and asserts both are in flight before either resolves; a serial
 * implementation would never let the second request appear.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { RemoteQueryPlan } from "@/entities/query/model/remoteQuery";
import { queryClient } from "@/shared/api/queryClient";
import { __resetSchedulerForTest } from "@/shared/api/requestScheduler";

// Minimal store mocks (same pattern as wikidataConnector.typeClobber.test.ts)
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

const ENTITY = "http://www.wikidata.org/entity/";
const WD_UUID = "l5-concurrency-test-uuid";

/** A 1×1 `path` plan — the operation whose label phase this suite gates. */
const pathPlan = (source: string, target: string): RemoteQueryPlan => ({
  kind: "remote",
  connectorId: "wikidata",
  sourceId: WD_UUID,
  sourceName: "Wikidata Explorer",
  operation: {
    kind: "path",
    sources: [{ id: source, label: source }],
    targets: [{ id: target, label: target }],
  },
});

const jsonResponse = (data: unknown): Response =>
  ({ ok: true, json: async () => data }) as unknown as Response;

/** Flush the microtask queue plus one macrotask turn. */
const settle = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

/** Pump `settle()` until `pred()` holds, or throw so a regression fails loudly. */
const waitUntil = async (
  pred: () => boolean,
  message: string,
  maxTurns = 50
): Promise<void> => {
  for (let i = 0; i < maxTurns; i++) {
    if (pred()) return;
    await settle();
  }
  throw new Error(`waitUntil timed out: ${message}`);
};

const fromQids = (url: string): Set<string> => {
  const decoded = decodeURIComponent(String(url));
  return new Set([...decoded.matchAll(/wd:(Q\d+)/g)].map((m) => m[1]!));
};

describe("L5 intra-operation parallelism", () => {
  beforeEach(() => {
    hasNode.mockReset().mockReturnValue(false);
    getNodeAttributes.mockReset();
    spawnSubgraph.mockReset();
    attachedSources = new Map();
    attachedSources.set(WD_UUID, {
      connectorId: "wikidata",
      sourceName: "Wikidata Explorer",
    });
    // No-op the WDQS host pacing; this suite exercises caller-side concurrency, not the scheduler.
    __resetSchedulerForTest();
    vi.unstubAllGlobals();
  });

  afterEach(() => {
    queryClient.clear();
    __resetSchedulerForTest();
    vi.unstubAllGlobals();
  });

  it("issues both path label resolvers concurrently in the wikidata:path label phase", async () => {
    // 1×1 path Q100 -P300-> Q200, resolved in a single hop so the run reaches the label
    // phase immediately. BFS fetches resolve instantly; the two label fetches are gated
    // so we can observe both in flight at once.
    const labelGate: Array<{ kind: "labels" | "instance"; release: () => void }> = [];
    const gatedFetch = vi.fn((url: string) => {
      const raw = String(url);
      const decoded = decodeURIComponent(raw);

      // resolvePathLabels → REST wbgetentities (labels only).
      if (raw.includes("wbgetentities")) {
        return new Promise<Response>((resolve) => {
          labelGate.push({
            kind: "labels",
            release: () =>
              resolve(
                jsonResponse({
                  entities: {
                    Q100: { labels: { en: { value: "Source" } } },
                    Q200: { labels: { en: { value: "Target" } } },
                    P300: { labels: { en: { value: "links to" } } },
                  },
                })
              ),
          });
        });
      }

      // resolvePathInstanceLabels → WDQS instance-of SPARQL.
      if (decoded.includes("itemInstanceLabel")) {
        return new Promise<Response>((resolve) => {
          labelGate.push({
            kind: "instance",
            release: () => resolve(jsonResponse({ results: { bindings: [] } })),
          });
        });
      }

      // BFS frontier queries — resolve immediately so we reach the label phase.
      const froms = fromQids(raw);
      const bindings: Array<Record<string, { value: string }>> = [];
      if (froms.has("Q100"))
        bindings.push({ from: { value: ENTITY + "Q100" }, neighbor: { value: ENTITY + "Q200" }, pd: { value: ENTITY + "P300" }, dir: { value: "out" } });
      if (froms.has("Q200"))
        bindings.push({ from: { value: ENTITY + "Q200" }, neighbor: { value: ENTITY + "Q100" }, pd: { value: ENTITY + "P300" }, dir: { value: "in" } });
      return Promise.resolve(jsonResponse({ results: { bindings } }));
    });
    vi.stubGlobal("fetch", gatedFetch);

    const resultPromise = wikidataConnector.executeRemoteQuery(pathPlan("Q100", "Q200"));

    // The proof: both label resolvers are in flight simultaneously. A serial
    // implementation would never fire the instance SPARQL while the gated label REST
    // call is still pending, so this would time out at length 1.
    await waitUntil(
      () => labelGate.length === 2,
      "both path label resolvers should be in flight concurrently"
    );
    expect(labelGate.map((g) => g.kind).sort()).toEqual(["instance", "labels"]);

    // Release both and let the run finish.
    for (const g of labelGate) g.release();
    const result = await resultPromise;
    expect(result.payload.nodes).toHaveLength(2);
    expect(result.payload.links).toHaveLength(1);
  });
});
