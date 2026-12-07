import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { parseRemoteQuery } from "./parseRemoteQuery";
import { parseTriple } from "./parseTriple";
import type { QueryTextContext } from "./queryTextTypes";
import { printRemoteQuery } from "./remoteQueryPrinter";

import {
  resolveWikidataMatchTerms,
  resolveWikidataTripleTerms,
} from "@/entities/query/lib/wikidataConnector/queryResolver";
import type { ConnectorDefinition } from "@/entities/query/model/connector";
import { connectorRegistry } from "@/entities/query/model/connector";
import type { RemoteOperation } from "@/entities/query/model/remoteQuery";

vi.mock("@/entities/query/lib/wikidataConnector/search", () => ({
  searchWikidataResolvedEntities: vi.fn(),
}));

const { searchWikidataResolvedEntities } = await import("@/entities/query/lib/wikidataConnector/search");
const searchMock = vi.mocked(searchWikidataResolvedEntities);

/** Same fixture idiom as `parseRemoteQuery.test.ts`: exact-label resolution only. */
const TERM_INDEX: Record<string, { id: string; label: string }> = {
  human: { id: "Q5", label: "human" },
  berlin: { id: "Q64", label: "Berlin" },
  "ada lovelace": { id: "Q7259", label: "Ada Lovelace" },
};

const stubConnector = (
  id: "wikidata" | "corpus",
  supported: ReadonlyArray<RemoteOperation["kind"]>,
  extra: Partial<ConnectorDefinition> = {}
): ConnectorDefinition =>
  ({
    id,
    label: id,
    materialization: "client-fetch",
    defaultSceneEntry: "none",
    capabilities: new Set(),
    supportsRemoteOperation: (operation: RemoteOperation["kind"]) => supported.includes(operation),
    executeRemoteQuery: vi.fn(),
    ownsNode: () => false,
    ...extra,
  }) as unknown as ConnectorDefinition;

const context: QueryTextContext = {
  knownKinds: [],
  entities: [],
  dataSources: [{ sourceId: "source-1", sourceName: "Wikidata Explorer", connectorId: "wikidata" }],
  selectedNodeIds: [],
  selectedEdgeKeys: [],
};

/** Mirrors `wbsearchentities`: an id-shaped query hits by id first (confirms
 *  a printed `Label (Id)` ref), else falls back to the exact-label lookup. */
const lookup = (query: string) => {
  const trimmed = query.trim();
  const byId = Object.values(TERM_INDEX).find((entity) => entity.id === trimmed);
  if (byId) return [byId];
  const hit = TERM_INDEX[trimmed.toLowerCase()];
  return hit ? [hit] : [];
};

beforeEach(() => {
  searchMock.mockReset();
  searchMock.mockImplementation(async (term: string) => lookup(term));
  connectorRegistry.register(
    stubConnector("wikidata", ["load", "lookup", "path", "match", "expand"], {
      resolveEntities: vi.fn(async ({ query }: { query: string }) => lookup(query)),
      resolveMatchTerms: resolveWikidataMatchTerms,
      resolveTripleTerms: resolveWikidataTripleTerms,
    })
  );
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("parseTriple", () => {
  it("lowers `? property object` to an inward expand anchored on the object", async () => {
    const proposal = await parseTriple("? place of birth Berlin", context);
    expect(proposal).not.toBeNull();
    expect(proposal!.plan.operation).toEqual({
      kind: "expand",
      anchor: { id: "Q64", label: "Berlin" },
      property: { id: "P19", label: "place of birth" },
      direction: "in",
      limit: 80,
    });
    expect(proposal!.unresolved).toEqual([]);
  });

  it("lowers `type property object` to a match, matching parseRemoteQuery's `find ... where` plan exactly", async () => {
    const triple = await parseTriple("human place of birth Berlin", context);
    const verbAnchored = await parseRemoteQuery("find human where birthplace:Berlin", context);
    expect(triple).not.toBeNull();
    expect(verbAnchored).not.toBeNull();
    expect(triple!.plan).toEqual(verbAnchored!.plan);
  });

  it("lowers `subject property ?` to an outward expand anchored on the subject", async () => {
    const proposal = await parseTriple("Ada Lovelace (Q7259) place of birth ?", context);
    expect(proposal).not.toBeNull();
    expect(proposal!.plan.operation).toEqual({
      kind: "expand",
      anchor: { id: "Q7259", label: "Ada Lovelace" },
      property: { id: "P19", label: "place of birth" },
      direction: "out",
      limit: 80,
    });
    expect(proposal!.unresolved).toEqual([]);
  });

  it("returns null for a verb-less phrase with no recognized property", async () => {
    await expect(parseTriple("Ada Lovelace Berlin", context)).resolves.toBeNull();
  });

  // A numeric object means the resolver SUCCEEDED (a `literal` slot, never
  // pushed to `unresolved`), but object literals are v1-deferred and the
  // lowering table only handles entity objects — so the triple falls through
  // to null rather than emit a runnable-looking proposal with an empty anchor.
  it("returns null for a literal object in the inward (`?`) form — v1-deferred", async () => {
    await expect(parseTriple("? place of birth 1990", context)).resolves.toBeNull();
  });

  it("returns null for a literal object in the type-subject form — v1-deferred", async () => {
    await expect(parseTriple("human place of birth 1990", context)).resolves.toBeNull();
  });

  it("still proposes an expand for an unresolved object, naming it in `unresolved` so Run is blocked", async () => {
    const proposal = await parseTriple("? place of birth Xzzqk", context);
    expect(proposal).not.toBeNull();
    expect(proposal!.plan.operation).toEqual({
      kind: "expand",
      anchor: { id: "", label: "Xzzqk" },
      property: { id: "P19", label: "place of birth" },
      direction: "in",
      limit: 80,
    });
    expect(proposal!.unresolved).toEqual([{ role: "entity", text: "Xzzqk" }]);
  });

  describe("round-trip through the full cascade", () => {
    it("re-derives the inward-expand anchor/property/direction from its own printed text", async () => {
      const proposal = await parseTriple("? place of birth Berlin", context);
      const reparsed = await parseRemoteQuery(printRemoteQuery(proposal!.plan), context);
      expect(reparsed).not.toBeNull();
      expect(reparsed!.plan.operation).toMatchObject({
        kind: "expand",
        anchor: { id: "Q64" },
        property: { id: "P19" },
        direction: "in",
      });
    });

    it("re-derives the outward-expand anchor/property/direction from its own printed text", async () => {
      const proposal = await parseTriple("Ada Lovelace (Q7259) place of birth ?", context);
      const reparsed = await parseRemoteQuery(printRemoteQuery(proposal!.plan), context);
      expect(reparsed).not.toBeNull();
      expect(reparsed!.plan.operation).toMatchObject({
        kind: "expand",
        anchor: { id: "Q7259" },
        property: { id: "P19" },
        direction: "out",
      });
    });
  });
});
