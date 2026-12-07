import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { buildCommandDocuments } from "./commandIndex";
import { parseRemoteQuery } from "./parseRemoteQuery";
import type { QueryTextContext } from "./queryTextTypes";
import { printRemoteQuery } from "./remoteQueryPrinter";

import { resolveWikidataMatchTerms } from "@/entities/query/lib/wikidataConnector/queryResolver";
import type { ConnectorDefinition } from "@/entities/query/model/connector";
import { connectorRegistry } from "@/entities/query/model/connector";
import { LOOKUP_LIMIT_DEFAULT } from "@/entities/query/model/remoteQuery";
import type { RemoteOperation, RemoteQueryPlan } from "@/entities/query/model/remoteQuery";

vi.mock("@/entities/query/lib/wikidataConnector/search", () => ({
  searchWikidataResolvedEntities: vi.fn(),
}));

const { searchWikidataResolvedEntities } = await import("@/entities/query/lib/wikidataConnector/search");
const searchMock = vi.mocked(searchWikidataResolvedEntities);

// A deterministic term index standing in for `wbsearchentities`; resolution is exact-label
// only, so an unknown term surfaces as unresolved rather than snapping to a first result.
const TERM_INDEX: Record<string, { id: string; label: string }> = {
  "ada lovelace": { id: "Q7259", label: "Ada Lovelace" },
  "dna": { id: "Q7430", label: "DNA" },
  "rna": { id: "Q11053", label: "RNA" },
  "egyptian pyramids": { id: "Q7371", label: "Egyptian pyramids" },
  "human": { id: "Q5", label: "human" },
  "berlin": { id: "Q64", label: "Berlin" },
  "scientist": { id: "Q901", label: "scientist" },
  "film": { id: "Q11424", label: "film" },
  // Label-reachable only by its exact, fuller label — the `planet` id-probe
  // (parsed out of a printed ref like `Mercury (planet)`) must miss so the
  // parser falls back to resolving the whole text as a label.
  "mercury (planet)": { id: "Q308", label: "Mercury (planet)" },
};

// A second "Ada Lovelace", reachable ONLY by id (absent from TERM_INDEX's label keys), so
// pinning `Q99999` proves the id-probe path rather than a lucky label match.
const ID_ONLY_FIXTURES: ReadonlyArray<{ id: string; label: string }> = [
  { id: "Q99999", label: "Ada Lovelace" },
];

const ALL_BY_ID: ReadonlyArray<{ id: string; label: string }> = [
  ...Object.values(TERM_INDEX),
  ...ID_ONLY_FIXTURES,
];

// Two stub connectors with disjoint capabilities; the parser must pick the host by asking
// `supportsRemoteOperation`, without either connector being named in the grammar.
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
    executeStructuralQuery: vi.fn(),
    ownsNode: () => false,
    ...extra,
  }) as unknown as ConnectorDefinition;

const context: QueryTextContext = {
  knownKinds: [],
  entities: [],
  dataSources: [
    { sourceId: "graph-1", sourceName: "Research Graph", connectorId: "corpus" },
    { sourceId: "source-1", sourceName: "Wikidata Explorer", connectorId: "wikidata" },
  ],
  selectedNodeIds: [],
  selectedEdgeKeys: [],
};

// Populated fresh in `beforeEach` so call-history assertions never leak across tests. Mirrors
// `wbsearchentities`: an id-shaped query is answered by an exact id match first.
let resolveEntitiesMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  searchMock.mockReset();
  searchMock.mockImplementation(async (term: string) => {
    const trimmed = term.trim();
    const byId = ALL_BY_ID.find((entity) => entity.id === trimmed);
    if (byId) return [byId];
    const hit = TERM_INDEX[trimmed.toLowerCase()];
    return hit ? [hit] : [];
  });
  resolveEntitiesMock = vi.fn(async ({ query }: { query: string }) => {
    const trimmed = query.trim();
    const byId = ALL_BY_ID.find((entity) => entity.id === trimmed);
    if (byId) return [byId];
    const hit = TERM_INDEX[trimmed.toLowerCase()];
    return hit ? [hit] : [];
  });
  connectorRegistry.register(stubConnector("wikidata", ["load", "lookup", "path", "match"], {
    resolveEntities: resolveEntitiesMock,
    resolveMatchTerms: resolveWikidataMatchTerms,
  }));
  connectorRegistry.register(stubConnector("corpus", ["load", "semantic"]));
});

afterEach(() => {
  vi.restoreAllMocks();
});

const parse = async (text: string) => {
  const proposal = await parseRemoteQuery(text, context);
  if (!proposal) throw new Error(`expected a proposal for: ${text}`);
  return proposal;
};

describe("parseRemoteQuery", () => {
  describe("load within", () => {
    it("parses roots, hops and depth, and prints back the text it parsed", async () => {
      const text = 'load within "a/b", "c.md" hops 2 depth 1';
      const proposal = await parse(text);
      expect(proposal.plan.operation).toEqual({ kind: "load", within: { roots: ["a/b", "c.md"], hops: 2, depth: 1 } });
      expect(printRemoteQuery(proposal.plan)).toBe(text);
      expect(proposal.canonicalText).toBe(text);
    });

    it("keeps a depth of 0 and a root with a quote in it", async () => {
      const proposal = await parse('load within "say \\"hi\\".md" depth 0');
      expect(proposal.plan.operation).toEqual({ kind: "load", within: { roots: ['say "hi".md'], depth: 0 } });
    });

    it("leaves depth off when none is said", async () => {
      const proposal = await parse('load within "f"');
      expect(proposal.plan.operation).toEqual({ kind: "load", within: { roots: ["f"] } });
    });
  });

  it("parses a bare lookup at depth 0", async () => {
    const proposal = await parse("find Ada Lovelace");
    expect(proposal.unresolved).toEqual([]);
    expect(proposal.plan.operation).toMatchObject({
      kind: "lookup",
      entity: { id: "Q7259", label: "Ada Lovelace" },
      depth: 0,
    });
  });

  it("parses an explicit lookup depth", async () => {
    const proposal = await parse("find Ada Lovelace depth 2");
    expect(proposal.plan.operation).toMatchObject({ kind: "lookup", depth: 2 });
  });

  // #60: depth 1 is now what one Enter on an entity runs, so its sentence is the query's
  // name in the Queries panel and the palette footer. Plain words, no "hop" jargon.
  it("explains a lookup with neighbors in plain words", async () => {
    expect((await parse("find Ada Lovelace depth 1")).explanation).toBe(
      "Bring Ada Lovelace and its neighbors from Wikidata Explorer."
    );
    expect((await parse("find Ada Lovelace depth 2")).explanation).toBe(
      "Bring Ada Lovelace and everything within two steps from Wikidata Explorer."
    );
  });

  it("routes `find <type> where ...` to match, not to a lookup of the whole phrase", async () => {
    const proposal = await parse("find human where birthplace:Berlin");
    expect(proposal.plan.operation.kind).toBe("match");
    expect(proposal.unresolved).toEqual([]);
  });

  it("resolves filter aliases to canonical properties", async () => {
    const proposal = await parse("find human where birthplace:Berlin and occupation:scientist limit 100");
    expect(proposal.plan.operation).toMatchObject({
      kind: "match",
      type: { id: "Q5", label: "human" },
      predicates: [
        { kind: "entity", property: { id: "P19", label: "place of birth" }, value: { id: "Q64", label: "Berlin" } },
        { kind: "entity", property: { id: "P106", label: "occupation" }, value: { id: "Q901", label: "scientist" } },
      ],
      limit: 100,
    });
    expect(proposal.unresolved).toEqual([]);
  });

  it("clamps an out-of-bounds limit rather than trusting the phrase", async () => {
    const proposal = await parse("find human where occupation:scientist limit 99999");
    expect(proposal.plan.operation).toMatchObject({ kind: "match", limit: 200 });
  });

  it("parses a numeric comparison filter", async () => {
    const proposal = await parse("find film where year>1990");
    expect(proposal.plan.operation).toMatchObject({
      kind: "match",
      predicates: [{ kind: "number", property: { id: "P577", label: "publication date" }, op: ">", value: 1990 }],
    });
  });

  it("parses a single-endpoint path", async () => {
    const proposal = await parse("fetch path DNA to Egyptian pyramids");
    expect(proposal.plan.operation).toMatchObject({
      kind: "path",
      sources: [{ id: "Q7430" }],
      targets: [{ id: "Q7371" }],
    });
  });

  it("parses a set-valued path", async () => {
    const proposal = await parse("fetch path DNA and RNA to Egyptian pyramids");
    expect(proposal.plan.operation).toMatchObject({
      kind: "path",
      sources: [{ id: "Q7430", label: "DNA" }, { id: "Q11053", label: "RNA" }],
      targets: [{ id: "Q7371" }],
    });
  });

  it("parses a quoted path intent", async () => {
    const proposal = await parse('fetch path DNA to Egyptian pyramids intent "shared discoverers"');
    expect(proposal.plan.operation).toMatchObject({
      kind: "path",
      semantic: { intent: "shared discoverers" },
    });
  });

  it("reports an unresolved entity instead of guessing", async () => {
    const proposal = await parse("find Nonexistent Thing");
    expect(proposal.unresolved).toEqual([{ role: "entity", text: "Nonexistent Thing" }]);
  });

  it("reports an unresolved filter property instead of dropping it", async () => {
    const proposal = await parse("find human where haircolor:Berlin");
    expect(proposal.unresolved).toContainEqual({ role: "property", text: "haircolor" });
  });

  it("returns null when no phrase applies", async () => {
    await expect(parseRemoteQuery("highlight kind:Person", context)).resolves.toBeNull();
  });

  it("returns null when no remote source is attached", async () => {
    await expect(parseRemoteQuery("find Ada Lovelace", { ...context, dataSources: [] })).resolves.toBeNull();
  });
});

describe("parseRemoteQuery host selection", () => {
  // The grammar names no connector. It asks each attached source's connector
  // whether it supports the operation, so capability — not identity — routes.
  it("routes an entity lookup to the connector that supports lookup", async () => {
    const proposal = await parse("find Ada Lovelace");
    expect(proposal.plan.connectorId).toBe("wikidata");
    expect(proposal.plan.sourceId).toBe("source-1");
  });

  // The `semantic` verb authors a source-agnostic sink, which fans out into one
  // RemoteOperation.semantic per capable source. That operation is an internal
  // execution unit, never a persisted producer, so the remote grammar declines
  // the phrase and parseCommandText owns it.
  it("declines the semantic verb, which authors a sink rather than a remote plan", async () => {
    await expect(parseRemoteQuery("semantic climate", context)).resolves.toBeNull();
  });

  it("returns null when the phrase is remote grammar no attached connector can serve", async () => {
    // `find` is well-formed remote grammar, but the only attached source's
    // connector declares load/semantic — not lookup. The parser declines rather
    // than routing the phrase somewhere that cannot run it.
    const graphOnly = { ...context, dataSources: [context.dataSources![0]!] };
    await expect(parseRemoteQuery("find Ada Lovelace", graphOnly)).resolves.toBeNull();
  });
});

describe("parseRemoteQuery entity refs", () => {
  // A printed `Label (Id)` ref pins the id via the connector's id-probe, not the
  // label-fuzzy fallback — the fix for the original lossiness bug where a
  // repeated label always resolved to whichever hit came back first.
  it("pins the id from a printed ref via an id-probe, not a label re-resolve", async () => {
    const proposal = await parse("find Ada Lovelace (Q7259)");
    expect(proposal.unresolved).toEqual([]);
    expect(proposal.plan.operation).toMatchObject({
      kind: "lookup",
      entity: { id: "Q7259", label: "Ada Lovelace" },
    });
    expect(resolveEntitiesMock).toHaveBeenCalledWith(expect.objectContaining({ query: "Q7259" }));
  });

  it("pins the second same-label entity by id — the original lossiness bug, now impossible", async () => {
    const proposal = await parse("find Ada Lovelace (Q99999)");
    expect(proposal.unresolved).toEqual([]);
    expect(proposal.plan.operation).toMatchObject({
      kind: "lookup",
      entity: { id: "Q99999", label: "Ada Lovelace" },
    });
  });

  it("falls back to whole-string label resolution when a ref's id cannot be confirmed", async () => {
    const proposal = await parse("find Foo (Q0)");
    expect(proposal.unresolved).toEqual([{ role: "entity", text: "Foo (Q0)" }]);
    expect(proposal.plan.operation).toMatchObject({ kind: "lookup", entity: { id: "", label: "Foo (Q0)" } });
  });

  it("resolves a parenthesized label by the whole-string label fallback when the id-probe misses", async () => {
    // `splitEntityRef` sees a shape-valid ref (`id: "planet"`), but no connector
    // id is literally "planet" — so the id-probe misses and the whole text
    // "Mercury (planet)" is tried as a label instead, landing on Q308.
    const proposal = await parse("find Mercury (planet)");
    expect(proposal.unresolved).toEqual([]);
    expect(proposal.plan.operation).toMatchObject({
      kind: "lookup",
      entity: { id: "Q308", label: "Mercury (planet)" },
    });
  });

  it("explains a lookup using the resolved label, never the raw ref text", async () => {
    const proposal = await parse("find Ada Lovelace (Q7259)");
    expect(proposal.explanation).toBe("Bring Ada Lovelace into the Scene from Wikidata Explorer.");
  });

  it("pins both path endpoints from printed refs", async () => {
    const proposal = await parse("fetch path Ada Lovelace (Q7259) to DNA (Q7430)");
    expect(proposal.unresolved).toEqual([]);
    expect(proposal.plan.operation).toMatchObject({
      kind: "path",
      sources: [{ id: "Q7259", label: "Ada Lovelace" }],
      targets: [{ id: "Q7430", label: "DNA" }],
    });
  });

  it("pins match type and predicate value ids from printed refs, not a label re-resolve", async () => {
    const proposal = await parse("find human (Q5) where place of birth:Berlin (Q64) limit 80");
    expect(proposal.unresolved).toEqual([]);
    expect(proposal.plan.operation).toMatchObject({
      kind: "match",
      type: { id: "Q5", label: "human" },
      predicates: [
        { kind: "entity", property: { id: "P19", label: "place of birth" }, value: { id: "Q64", label: "Berlin" } },
      ],
      limit: 80,
    });
    expect(searchMock).toHaveBeenCalledWith("Q5");
    expect(searchMock).toHaveBeenCalledWith("Q64");
  });

  it("explains a match using the resolved type label, never the printed ref", async () => {
    const proposal = await parse("find human (Q5) where birthplace:Berlin (Q64)");
    expect(proposal.explanation).toContain("Find human matching");
    expect(proposal.explanation).not.toContain("(Q5)");
  });

  it("re-derives a match operation built directly from fixture entities", async () => {
    const plan: RemoteQueryPlan = {
      kind: "remote",
      connectorId: "wikidata",
      sourceId: "source-1",
      sourceName: "Wikidata Explorer",
      operation: {
        kind: "match",
        type: { id: "Q5", label: "human" },
        predicates: [
          { kind: "entity", property: { id: "P19", label: "place of birth" }, value: { id: "Q64", label: "Berlin" } },
        ],
        limit: 80,
      },
    };
    const reparsed = await parse(printRemoteQuery(plan));
    expect(reparsed.plan.operation).toEqual(plan.operation);
  });

  it("re-derives a lookup operation built directly from a fixture entity", async () => {
    const plan: RemoteQueryPlan = {
      kind: "remote",
      connectorId: "wikidata",
      sourceId: "source-1",
      sourceName: "Wikidata Explorer",
      operation: {
        kind: "lookup",
        entity: { id: "Q7259", label: "Ada Lovelace" },
        depth: 1,
        direction: "both",
        limit: LOOKUP_LIMIT_DEFAULT,
      },
    };
    const reparsed = await parse(printRemoteQuery(plan));
    expect(reparsed.plan.operation).toEqual(plan.operation);
  });

  it("re-derives a path operation built directly from fixture entities", async () => {
    const plan: RemoteQueryPlan = {
      kind: "remote",
      connectorId: "wikidata",
      sourceId: "source-1",
      sourceName: "Wikidata Explorer",
      operation: {
        kind: "path",
        sources: [{ id: "Q7259", label: "Ada Lovelace" }],
        targets: [{ id: "Q7430", label: "DNA" }],
      },
    };
    const reparsed = await parse(printRemoteQuery(plan));
    expect(reparsed.plan.operation).toEqual(plan.operation);
  });
});

describe("parseRemoteQuery ∘ printRemoteQuery", () => {
  // The round-trip is the correctness oracle for the text surface: a plan that
  // prints to a phrase the parser cannot rebuild is not text-total, and every
  // durable query is persisted as one of these plans.
  it.each([
    "find Ada Lovelace",
    "find Ada Lovelace depth 1",
    "find Ada Lovelace depth 2",
    "fetch path DNA to Egyptian pyramids",
    "fetch path DNA and RNA to Egyptian pyramids",
    'fetch path DNA to Egyptian pyramids intent "shared discoverers"',
    "find human where birthplace:Berlin and occupation:scientist limit 100",
    "find film where year>1990",
  ])("round-trips %s", async (text) => {
    const proposal = await parse(text);
    expect(proposal.unresolved).toEqual([]);
    expect(proposal.canonicalText).toBe(printRemoteQuery(proposal.plan));

    const reparsed = await parse(proposal.canonicalText);
    expect(reparsed.unresolved).toEqual([]);
    expect(reparsed.plan.operation).toEqual(proposal.plan.operation);
    expect(reparsed.canonicalText).toBe(proposal.canonicalText);
  });
});

describe("remote plan durability", () => {
  it("keeps remote plans free of backend source strings and parameter bags", async () => {
    const plan: RemoteQueryPlan = (await parse("find human where birthplace:Berlin limit 100")).plan;
    const serialized = JSON.stringify(plan);
    expect(serialized).not.toContain("params");
    expect(serialized).not.toContain('"source":');
    expect(serialized).not.toContain("SELECT");
  });
});

// #76: a discovery template must print a form the grammar actually accepts. `path: A to B`
// (with a colon) was the printed form in the vocabulary, and the remote grammar rejects it.
describe("the path discovery template round-trips through the parser (#76)", () => {
  it("fills to a phrase that parses as a path between the two named entities", async () => {
    const doc = buildCommandDocuments(context).find((d) => d.id === "template:path");
    expect(doc).toBeDefined();
    const filled = doc!.value.replace("<A>", "Ada Lovelace").replace("<B>", "Egyptian pyramids");
    const proposal = await parse(filled);
    expect(proposal.plan.operation.kind).toBe("path");
    expect(proposal.unresolved).toEqual([]);
    expect(proposal.plan.operation).toMatchObject({
      sources: [{ id: "Q7259" }],
      targets: [{ id: "Q7371" }],
    });
  });
});
