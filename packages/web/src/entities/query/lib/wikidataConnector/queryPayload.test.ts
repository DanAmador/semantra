import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { wikidataConnector } from "../wikidataConnector";

import { loadExpandRows } from "./expandBatch";
import { buildSeedPayload } from "./payload";
import type { SparqlRow } from "./sparql";
import { WIKIDATA_ENTITY_PREFIX } from "./sparql";

import type { RemoteQueryPlan } from "@/entities/query/model/remoteQuery";

// The two fetch cores a lookup lowers onto. Mocking them keeps this test about
// the lookup's OWN contract (what it unions into the payload at each depth)
// rather than about WDQS/REST transport, which their own suites cover.
// (`vi.mock` hoists above the imports, so declaring it here satisfies
// import-order lint without changing behavior; restored 2026-07-24 after a
// lint pass accidentally deleted both mocks and broke the suite.)
vi.mock("./payload", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./payload")>()),
  buildSeedPayload: vi.fn(),
}));
vi.mock("./expandBatch", () => ({ loadExpandRows: vi.fn() }));

const seedMock = vi.mocked(buildSeedPayload);
const expandMock = vi.mocked(loadExpandRows);

const SOURCE = "wd";
const ROOT = "Q7259";

const plan = (depth: 0 | 1 | 2): RemoteQueryPlan => ({
  kind: "remote",
  connectorId: "wikidata",
  sourceId: SOURCE,
  sourceName: "Wikidata",
  operation: {
    kind: "lookup",
    entity: { id: ROOT, label: "Ada Lovelace" },
    depth,
    direction: "out",
    limit: 2,
  },
});

const uri = (id: string) => `${WIKIDATA_ENTITY_PREFIX}${id}`;

/** One neighbour row (post-`simplifyBindings` shape) for center → neighbor. */
const row = (item: string, neighbor: string): SparqlRow => ({
  item: uri(item),
  neighbor: uri(neighbor),
  neighborLabel: `Label ${neighbor}`,
  prop: uri("P31"),
  propLabel: "instance of",
  direction: "out",
});

const nodeIds = (payload: { nodes: Array<{ id: string | null }> }) =>
  payload.nodes.map((node) => String(node.id));

describe("Wikidata lookup", () => {
  beforeEach(() => {
    seedMock.mockReset().mockResolvedValue({
      nodes: [{ id: `${SOURCE}:${ROOT}`, label: "Ada Lovelace", properties: { wikidataId: ROOT } }],
      links: [],
    } as never);
    expandMock.mockReset().mockResolvedValue([]);
  });
  afterEach(() => vi.restoreAllMocks());

  it("emits the root alone at depth zero — no neighbour fetch at all", async () => {
    const result = await wikidataConnector.executeRemoteQuery(plan(0));

    expect(result.payload.nodes).toMatchObject([{ id: `${SOURCE}:${ROOT}` }]);
    expect(result.payload.links).toEqual([]);
    // Depth 0 is the former `wikidata:seed`: the root fetch runs, the expand
    // fetch must not.
    expect(seedMock).toHaveBeenCalledTimes(1);
    expect(expandMock).not.toHaveBeenCalled();
  });

  it("emits the root PLUS its neighbours and edges at depth one, in one operation", async () => {
    expandMock.mockResolvedValue([row(ROOT, "Q1")]);

    const result = await wikidataConnector.executeRemoteQuery(plan(1));

    // The lookup always returns its root — that is what lets depth 1 replace the
    // old seed+expand union with a single operation.
    const ids = nodeIds(result.payload);
    expect(ids).toContain(`${SOURCE}:${ROOT}`);
    expect(ids).toContain(`${SOURCE}:Q1`);
    expect(result.payload.links).toHaveLength(1);
    expect(seedMock).toHaveBeenCalledTimes(1);
    expect(expandMock).toHaveBeenCalledTimes(1);
    // The operation's own direction/limit reach the fetch — not defaults.
    expect(expandMock).toHaveBeenCalledWith(ROOT, 2, "out");
  });
});
