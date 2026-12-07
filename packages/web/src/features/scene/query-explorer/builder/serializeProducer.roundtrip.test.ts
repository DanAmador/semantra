import fc from "fast-check";
import { describe, expect, it, vi } from "vitest";

// Register connectors so the Wikidata connector is resolvable by id — the remote
// arms below ask it to resolve their terms via `parseRemoteQuery`.
import "@/entities/query/lib/connectors";

import { producerFromCommands } from "./producerFromCommand";
import { serializeProducer, type HandleForResultId } from "./serializeProducer";

import type { QueryTextContext } from "@/entities/query/command/text";
import { parseCommandText } from "@/entities/query/command/text";
import { parseRemoteQuery } from "@/entities/query/command/text/parseRemoteQuery";
import {
  all,
  byEdge,
  byId,
  byKind,
  byQueryResult,
  derive,
  edgePattern,
  filter,
  neighbors,
  andEffector,
  notEffector,
  orEffector,
  type Effector,
  type PredicateOp,
  type Source,
  type SourceDirection,
} from "@/entities/query/model/derivedQuery";
import type { Producer } from "@/entities/query/model/namedQuery";
import type {
  MatchPredicate,
  RemoteOperation,
  RemoteQueryPlan,
  ResolvedEntity,
} from "@/entities/query/model/remoteQuery";

/**
 * Property-tested lossless round-trip (`parse(serialize(ast)) === ast`) over the composer's
 * round-trippable AST subset; a few constructs (byEdgeId, multi-id byId, Source-level and/or/not)
 * have no distinct surface syntax and are excluded from the generator, not bugs. Remote arms close
 * a separate loop through `parseRemoteQuery` (async term resolution) since it can't run synchronously.
 */

const KINDS = ["Person", "Document", "Character", "MoralAlignment", "Place"];
const EDGE_TYPES = ["alignedTo", "mentions", "rel"];
const ENTITY_IDS = ["n1", "n2", "n3"];
const HANDLES = [
  { handle: "ada", id: "q-ada", resultId: "named:q-ada" },
  { handle: "founders", id: "q-founders", resultId: "named:q-founders" },
];

const context: QueryTextContext = {
  knownKinds: [...KINDS, "A", "B"],
  knownEdgeTypes: EDGE_TYPES,
  entities: ENTITY_IDS.map((id, i) => ({
    id,
    label: `Entity ${i + 1}`,
    type: "Person",
  })),
  dataSources: [
    { sourceId: "proj-1", sourceName: "History", status: "loaded", nodes: 10 },
  ],
  selectedNodeIds: [],
  selectedEdgeKeys: [],
  namedQueries: HANDLES,
};

const handleForResultId: HandleForResultId = (id) =>
  HANDLES.find((h) => h.resultId === id)?.handle;

const roundTrip = (producer: Producer): Producer | null => {
  const text = serializeProducer(producer, handleForResultId);
  const [candidate] = parseCommandText(text, context);
  return candidate ? producerFromCommands(candidate.commands) : null;
};

// Path candidates only fire when a Wikidata source is attached, so the path property arm
// round-trips through a Wikidata-scoped context rather than the default (imported file) one.
const wikidataContext: QueryTextContext = {
  ...context,
  dataSources: [
    {
      sourceId: "wd-1",
      sourceName: "Wikidata",
      status: "loaded",
      nodes: 0,
      connectorId: "wikidata",
      attached: true,
    },
  ],
};

/**
 * Deterministic term index the remote arms resolve against; mocking the network seam (not
 * `resolveEntities`) keeps the real resolver chain under test. Labels avoid the grammar's
 * separators (` to `, ` and `, ` where `, ` depth `, ` intent `, ` limit `, `:`) since one would
 * print a phrase that re-parses into different terms.
 */
const TERM_INDEX: ResolvedEntity[] = [
  { id: "Q7259", label: "Ada Lovelace" },
  { id: "Q7430", label: "DNA" },
  { id: "Q11053", label: "RNA" },
  { id: "Q7371", label: "Egyptian pyramids" },
  { id: "Q64", label: "Berlin" },
  { id: "Q901", label: "scientist" },
  { id: "Q5", label: "human" },
  { id: "Q11424", label: "film" },
];

vi.mock("@/entities/query/lib/wikidataConnector/search", () => ({
  // Matches by label (the pre-existing path) OR by id — the printer now emits
  // `Label (Id)` refs, and the parser's id-probe queries with the bare id, so
  // the fixture must answer that the same way `wbsearchentities` would.
  searchWikidataResolvedEntities: async (query: string) => {
    const trimmed = query.trim().toLowerCase();
    return TERM_INDEX.filter(
      (entity) => entity.label.toLowerCase() === trimmed || entity.id.toLowerCase() === trimmed
    );
  },
  searchWikidataEntities: async () => [],
}));

const remoteOf = (operation: RemoteOperation): Producer => ({
  kind: "remote",
  plan: {
    kind: "remote",
    connectorId: "wikidata",
    sourceId: "wd-1",
    sourceName: "Wikidata",
    operation,
  },
});

/** serialize → parse → the plan the phrase rebuilt. `null` when it parsed as nothing. */
const roundTripRemote = async (producer: Producer): Promise<RemoteQueryPlan | null> => {
  const text = serializeProducer(producer, handleForResultId);
  const proposal = await parseRemoteQuery(text, wikidataContext);
  return proposal?.plan ?? null;
};

const expectRemoteRoundTrip = (arb: fc.Arbitrary<RemoteOperation>, numRuns = 200) =>
  fc.assert(
    fc.asyncProperty(arb, async (operation) => {
      const producer = remoteOf(operation);
      expect(await roundTripRemote(producer)).toEqual(
        (producer as Extract<Producer, { kind: "remote" }>).plan
      );
    }),
    { numRuns }
  );

// --- Arbitraries over the round-trippable subset ----------------------------

const kindArb = fc.constantFrom(...KINDS);
const edgeTypeArb = fc.constantFrom(...EDGE_TYPES);
const directionArb: fc.Arbitrary<SourceDirection> = fc.constantFrom(
  "in",
  "out",
  "both"
);
const opArb: fc.Arbitrary<PredicateOp> = fc.constantFrom(
  "=",
  "!=",
  "~",
  ">",
  ">=",
  "<",
  "<="
);
const attrArb = fc.constantFrom("year", "role", "name", "score");
// Values must re-tokenize identically: alphanumerics, optionally a single
// internal space (exercises the serializer's quoting path).
const predValueArb = fc.constantFrom("2020", "founder", "high", "Ada Lovelace");

// --- Remote arbitraries over the deterministic term index -------------------

const entityArb: fc.Arbitrary<ResolvedEntity> = fc.constantFrom(...TERM_INDEX);
const endpointsArb: fc.Arbitrary<ResolvedEntity[]> = fc
  .uniqueArray(entityArb, { minLength: 1, maxLength: 2, selector: (e) => e.id });

// Intent is a quoted terminal phrase; an embedded `"` would close it early.
const intentArb: fc.Arbitrary<string> = fc.constantFrom(
  "science fiction",
  "philosophy",
  "shared influences",
  "mathematics"
);

// Strict + beam-with-intent path operation; endpoint sets are kept disjoint since a path
// whose source is also its target is degenerate authoring input.
const pathOperationArb: fc.Arbitrary<RemoteOperation> = fc
  .tuple(endpointsArb, endpointsArb, fc.option(intentArb, { nil: undefined }))
  .filter(([sources, targets]) => !sources.some((s) => targets.some((t) => t.id === s.id)))
  .map(([sources, targets, intent]) => ({
    kind: "path" as const,
    sources,
    targets,
    ...(intent ? { semantic: { intent } } : {}),
  }));

// Seed (`+0`) and expand (`+1`/`+2`) are one `lookup` operation; `direction`/`limit`
// are pinned to the parser's defaults since neither has a printed phrase.
const lookupOperationArb: fc.Arbitrary<RemoteOperation> = fc
  .tuple(entityArb, fc.constantFrom(0 as const, 1 as const, 2 as const))
  .map(([entity, depth]) => ({
    kind: "lookup" as const,
    entity,
    depth,
    direction: "both" as const,
    limit: 80,
  }));

// `match` predicates are drawn per-property to agree with the connector's dictionary:
// P577 (publication date) is the numeric arm, everything else is entity-valued.
const entityPredicateArb: fc.Arbitrary<MatchPredicate> = fc
  .tuple(
    fc.constantFrom(
      { id: "P19", label: "place of birth" },
      { id: "P106", label: "occupation" },
      { id: "P17", label: "country" }
    ),
    fc.constantFrom(...TERM_INDEX)
  )
  .map(([property, value]) => ({ kind: "entity" as const, property, value }));

const numberPredicateArb: fc.Arbitrary<MatchPredicate> = fc
  .tuple(fc.constantFrom("=" as const, ">" as const, ">=" as const, "<" as const, "<=" as const), fc.integer({ min: 1, max: 2026 }))
  .map(([op, value]) => ({
    kind: "number" as const,
    property: { id: "P577", label: "publication date" },
    op,
    value,
  }));

const matchOperationArb: fc.Arbitrary<RemoteOperation> = fc
  .tuple(
    fc.constantFrom(
      { id: "Q5", label: "human" },
      { id: "Q11424", label: "film" }
    ),
    fc.array(fc.oneof(entityPredicateArb, numberPredicateArb), { minLength: 1, maxLength: 3 }),
    fc.integer({ min: 1, max: 200 })
  )
  .map(([type, predicates, limit]) => ({ kind: "match" as const, type, predicates, limit }));

/** Atoms: leaf sources that round-trip on their own. */
const atomArb: fc.Arbitrary<Source> = fc.oneof(
  fc.constant(all()),
  kindArb.map(byKind),
  fc.constantFrom(...ENTITY_IDS).map((id) => byId([id])),
  fc.constantFrom(...HANDLES.map((h) => h.resultId)).map(byQueryResult),
  edgeTypeArb.map((t) => byEdge(t, "both"))
);

const filterArb: fc.Arbitrary<Extract<Effector, { kind: "filter" }>> = fc
  .tuple(attrArb, opArb, predValueArb)
  .map(([attr, op, value]) => filter(attr, op, value) as Extract<Effector, { kind: "filter" }>);

/** A pure-filter derive renders as `atom[ … ]` and round-trips as a source. */
const filterDeriveArb: fc.Arbitrary<Source> = fc
  .tuple(atomArb, fc.array(filterArb, { minLength: 1, maxLength: 2 }))
  .map(([base, filters]) => derive(base, filters));

/** Operand of a set-op effector: an atom or a (possibly grouped) derive. */
const operandArb: fc.Arbitrary<Source> = fc.oneof(
  { weight: 3, arbitrary: atomArb },
  { weight: 1, arbitrary: filterDeriveArb },
  {
    weight: 1,
    arbitrary: fc
      .tuple(atomArb, directionArb, fc.integer({ min: 1, max: 3 }))
      .map(([base, dir, depth]) => derive(base, [neighbors(depth, dir)])),
  }
);

const neighborsArb: fc.Arbitrary<Effector> = fc
  .tuple(fc.integer({ min: 1, max: 3 }), directionArb)
  .map(([depth, dir]) => neighbors(depth, dir));

const setOpEffectorArb: fc.Arbitrary<Effector> = fc.oneof(
  operandArb.map(notEffector),
  operandArb.map(andEffector),
  operandArb.map(orEffector)
);

const effectorArb: fc.Arbitrary<Effector> = fc.oneof(neighborsArb, setOpEffectorArb);

/** Top-level pipeline source: an atom, an edge pattern, or a filter-derive. */
const sourceArb: fc.Arbitrary<Source> = fc.oneof(
  { weight: 4, arbitrary: atomArb },
  { weight: 1, arbitrary: filterDeriveArb },
  {
    weight: 2,
    arbitrary: fc
      .tuple(
        kindArb.map(byKind),
        directionArb,
        fc.option(edgeTypeArb, { nil: undefined }),
        fc.option(kindArb.map(byKind), { nil: undefined })
      )
      .map(([from, dir, type, to]) => edgePattern(from, dir, type, to)),
  }
);

const pipelineOf = (source: Source, effectors: Effector[] = []): Producer => ({
  kind: "pipeline",
  source,
  effectors,
});

const expectRoundTrip = (arb: fc.Arbitrary<Producer>, numRuns = 300) =>
  fc.assert(
    fc.property(arb, (producer) => {
      expect(roundTrip(producer)).toEqual(producer);
    }),
    { numRuns }
  );

describe("serializeProducer ↔ parse round-trip (property)", () => {
  it("round-trips atom sources", () => {
    expectRoundTrip(atomArb.map((s) => pipelineOf(s)));
  });

  it("round-trips atoms with neighbor effectors", () => {
    expectRoundTrip(
      fc
        .tuple(atomArb, fc.array(neighborsArb, { maxLength: 3 }))
        .map(([s, e]) => pipelineOf(s, e))
    );
  });

  it("round-trips a single-filter derive source", () => {
    expectRoundTrip(
      fc
        .tuple(atomArb, filterArb)
        .map(([base, f]) => pipelineOf(derive(base, [f])))
    );
  });

  it("round-trips a multi-filter derive source", () => {
    expectRoundTrip(
      fc
        .tuple(atomArb, fc.array(filterArb, { minLength: 2, maxLength: 3 }))
        .map(([base, fs]) => pipelineOf(derive(base, fs)))
    );
  });

  it("round-trips edge patterns (typed/untyped, every direction, with and without a far endpoint)", () => {
    expectRoundTrip(
      fc
        .tuple(
          kindArb.map(byKind),
          directionArb,
          fc.option(edgeTypeArb, { nil: undefined }),
          fc.option(kindArb.map(byKind), { nil: undefined })
        )
        .map(([from, dir, type, to]) => pipelineOf(edgePattern(from, dir, type, to)))
    );
  });

  it("round-trips set-op effectors with atom operands", () => {
    expectRoundTrip(
      fc
        .tuple(
          atomArb,
          fc.array(
            fc.oneof(atomArb.map(notEffector), atomArb.map(andEffector), atomArb.map(orEffector)),
            { minLength: 1, maxLength: 3 }
          )
        )
        .map(([s, e]) => pipelineOf(s, e))
    );
  });

  it("round-trips set-op effectors with derive operands", () => {
    expectRoundTrip(
      fc.tuple(atomArb, fc.array(setOpEffectorArb, { minLength: 1, maxLength: 2 })).map(([s, e]) =>
        pipelineOf(s, e)
      )
    );
  });

  it("round-trips arbitrary mixed pipelines", () => {
    expectRoundTrip(
      fc.tuple(sourceArb, fc.array(effectorArb, { maxLength: 3 })).map(([s, e]) =>
        pipelineOf(s, e)
      )
    );
  });

  // `parseRemoteQuery(serializeProducer(p)) === p.plan` for every `path` plan
  // (strict + beam-with-intent), fast-check owned so the demo centerpiece can
  // never silently lose its round-trip again.
  it("round-trips Wikidata path plans (strict + beam intent)", async () => {
    await expectRemoteRoundTrip(pathOperationArb);
  });

  // What the `<entity> +N` seed+expand compound became. One `lookup` plan
  // prints as `find <label>[ depth N]` and re-parses through the connector's
  // `resolveEntities` seam.
  it("round-trips Wikidata lookup plans across the whole depth band", async () => {
    await expectRemoteRoundTrip(lookupOperationArb);
  });

  // The vertical slice's discovery arm: labels in, QIDs out, and the canonical
  // property label ("place of birth") must resolve back to the P19 it printed
  // from — the asymmetry that would otherwise make a match plan unrebuildable.
  it("round-trips Wikidata match plans (entity + numeric predicates)", async () => {
    await expectRemoteRoundTrip(matchOperationArb);
  });
});
