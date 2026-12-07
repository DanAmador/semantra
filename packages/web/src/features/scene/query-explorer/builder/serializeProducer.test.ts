import { describe, expect, it } from "vitest";

// Register connectors so the connector-contributed candidates are available for the round-trip.
import "@/entities/query/lib/connectors";

import { producerFromCommands } from "./producerFromCommand";
import {
  serializeProducer,
  serializeSource,
  type HandleForResultId,
} from "./serializeProducer";

import type { QueryTextContext } from "@/entities/query/command/text";
import { parseCommandText } from "@/entities/query/command/text";
import {
  byId,
  byKind,
  byQueryResult,
  derive,
  edgePattern,
  neighbors,
  notEffector,
  type Source,
} from "@/entities/query/model/derivedQuery";
import type { Producer } from "@/entities/query/model/namedQuery";
import type { RemoteOperation } from "@/entities/query/model/remoteQuery";
import {
  DEFAULT_SINK_THRESHOLD01,
  SINK_FANOUT_LIMIT,
} from "@/entities/query/model/semanticQuery";

const context: QueryTextContext = {
  knownKinds: ["Person", "Document", "Character", "MoralAlignment", "A", "B"],
  knownEdgeTypes: ["alignedTo", "rel"],
  entities: [{ id: "n1", label: "Ada Lovelace", type: "Person" }],
  dataSources: [
    {
      sourceId: "proj-1",
      sourceName: "History",
      connectorId: "imported",
      status: "loaded",
      nodes: 10,
      attached: true,
    },
  ],
  selectedNodeIds: [],
  selectedEdgeKeys: [],
  namedQueries: [{ handle: "ada", id: "q-ada", resultId: "named:q-ada" }],
};

const handleForResultId: HandleForResultId = (id) =>
  id === "named:q-ada" ? "ada" : undefined;

/** Serialize → parse → re-derive: the round-trip the operand editor relies on. */
const roundTrip = (producer: Producer): Producer | null => {
  const text = serializeProducer(producer, handleForResultId);
  const [candidate] = parseCommandText(text, context);
  return candidate ? producerFromCommands(candidate.commands) : null;
};

/** Parse a command and return the lowered `source` of its first applyEffect. */
const loweredSource = (text: string): Source => {
  const [candidate] = parseCommandText(text, context);
  const command = candidate?.commands.find(
    (c) => c.family === "traversal" && c.kind === "applyEffect"
  );
  if (!command || command.family !== "traversal" || command.kind !== "applyEffect") {
    throw new Error(`no applyEffect command lowered from "${text}"`);
  }
  return command.source!;
};

describe("predicate bracket round-trip", () => {
  it("serializes a single-clause predicate to bracket form and re-parses identically", () => {
    const s1 = loweredSource("highlight Person[year>2020]");
    const text = serializeSource(s1, () => undefined);
    expect(text).toBe("kind:Person[year>2020]");
    expect(loweredSource(`highlight ${text}`)).toEqual(s1);
  });

  it("serializes a multi-clause predicate, preserving quoting, and re-parses identically", () => {
    const s1 = loweredSource('highlight Person[year>2020, role="founder"]');
    const text = serializeSource(s1, () => undefined);
    expect(text).toBe('kind:Person[year>2020, role=founder]');
    expect(loweredSource(`highlight ${text}`)).toEqual(s1);
  });
});

describe("edgePattern round-trip", () => {
  it("serializes a typed outgoing arrow back to itself and re-parses identically", () => {
    const s1 = loweredSource("highlight kind:Character -alignedTo-> kind:MoralAlignment");
    const text = serializeSource(s1, () => undefined);
    expect(text).toBe("kind:Character -alignedTo-> kind:MoralAlignment");
    expect(loweredSource(`highlight ${text}`)).toEqual(s1);
  });

  it("round-trips an untyped both-direction arrow (`--`)", () => {
    const s1 = loweredSource("highlight kind:A -- kind:B");
    const text = serializeSource(s1, () => undefined);
    expect(text).toBe("kind:A -- kind:B");
    expect(loweredSource(`highlight ${text}`)).toEqual(s1);
  });

  it("round-trips an untyped incoming arrow (`<--`)", () => {
    const s1 = loweredSource("highlight kind:A <-- kind:B");
    const text = serializeSource(s1, () => undefined);
    expect(text).toBe("kind:A <-- kind:B");
    expect(loweredSource(`highlight ${text}`)).toEqual(s1);
  });

  it("serializes a `to`-less pattern without a trailing endpoint", () => {
    const source = edgePattern(byKind("A"), "out", "rel");
    expect(serializeSource(source, () => undefined)).toBe("kind:A -rel->");
  });
});

/** A remote producer over the Wikidata source `context` declares. */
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

const dna = { id: "Q7430", label: "DNA" };
const pyramids = { id: "Q7371", label: "Egyptian pyramids" };

describe("serializeProducer ↔ producerFromCommands round-trip", () => {
  // A remote producer has no spelling of its own; it defers wholly to `printRemoteQuery`
  // (covered exhaustively in remoteQueryPrinter.test.ts and serializeProducer.roundtrip.test.ts).
  it("serializes a strict path plan through the canonical remote printer", () => {
    expect(serializeProducer(remoteOf({ kind: "path", sources: [dna], targets: [pyramids] })))
      .toBe("fetch path DNA (Q7430) to Egyptian pyramids (Q7371)");
  });

  it("serializes a semantic path plan with terminal quoted intent", () => {
    expect(
      serializeProducer(
        remoteOf({
          kind: "path",
          sources: [dna],
          targets: [pyramids],
          semantic: { intent: "science fiction" },
        })
      )
    ).toBe('fetch path DNA (Q7430) to Egyptian pyramids (Q7371) intent "science fiction"');
  });

  it("serializes a compound union of remote path plans", () => {
    expect(
      serializeProducer({
        kind: "compound",
        op: "union",
        concurrency: 2,
        children: [
          {
            id: "wikidata:path:Q7430__Q7371",
            handle: "wikidatapathdnatopyramids",
            producer: remoteOf({ kind: "path", sources: [dna], targets: [pyramids] }),
          },
          {
            id: "wikidata:path:Q7371__Q7430",
            handle: "wikidatapathpyramidstodna",
            producer: remoteOf({ kind: "path", sources: [pyramids], targets: [dna] }),
          },
        ],
      })
    ).toBe("fetch path DNA (Q7430) to Egyptian pyramids (Q7371) OR fetch path Egyptian pyramids (Q7371) to DNA (Q7430)");
  });

  // The path/lookup/match print↔parse round-trips now live in serializeProducer.roundtrip.test.ts,
  // fast-check owned over the whole `RemoteOperation` union rather than duplicated here.

  const wikidataContext: QueryTextContext = {
    ...context,
    dataSources: [
      {
        sourceId: "wd-1",
        sourceName: "Wikidata",
        connectorId: "wikidata",
        status: "loaded",
        attached: true,
      },
    ],
  };

  it("round-trips a bare `fetch path A to B` to a strict path producer", () => {
    const [candidate] = parseCommandText("fetch path Q42 to Q21", wikidataContext);
    // No `semanticMode` field: the intent IS the mode. `semantic` absent means a
    // strict shortest path; present means a beam search. There is also no
    // singular/array split — a path operation's endpoints are always sets.
    expect(producerFromCommands(candidate?.commands ?? [])).toEqual({
      kind: "remote",
      plan: {
        kind: "remote",
        connectorId: "wikidata",
        sourceId: "wd-1",
        sourceName: "Wikidata",
        operation: {
          kind: "path",
          sources: [{ id: "Q42", label: "Q42" }],
          targets: [{ id: "Q21", label: "Q21" }],
        },
      },
    });
  });

  it("round-trips a byKind + neighbors pipeline", () => {
    const producer: Producer = {
      kind: "pipeline",
      source: byKind("Person"),
      effectors: [neighbors(2, "out")],
    };
    expect(roundTrip(producer)).toEqual(producer);
  });

  it("round-trips a set-op pipeline (all minus a derived neighborhood)", () => {
    const producer: Producer = {
      kind: "pipeline",
      source: { kind: "all" },
      effectors: [notEffector(derive(byId(["n1"]), [neighbors(1, "both")]))],
    };
    expect(roundTrip(producer)).toEqual(producer);
  });

  it("round-trips a `@handle` reference source", () => {
    const producer: Producer = {
      kind: "pipeline",
      source: byQueryResult("named:q-ada"),
      effectors: [],
    };
    expect(roundTrip(producer)).toEqual(producer);
  });

  // `semantic` authors a SINK, not a remote plan: source-agnostic, scores nodes already in
  // the scene. Bounds deliberately don't print; the runtime recomputes the limit per fan-out.
  it("round-trips the `semantic` verb as a sink producer", () => {
    const producer: Producer = {
      kind: "sink",
      text: "early computing",
      threshold01: DEFAULT_SINK_THRESHOLD01,
      limit: SINK_FANOUT_LIMIT,
      scope: "attached-scene",
    };
    expect(serializeProducer(producer)).toBe("semantic early computing");
    expect(roundTrip(producer)).toEqual(producer);
  });

  // `ask`/`load` still mint `gen: "rag"` / `gen: "loadAll"`, which no longer inhabit
  // `Producer`; restore these once they map to RemoteOperation.rag / RemoteOperation.load.
  it.todo("round-trips `ask` once rag is a RemoteOperation (task 8)");
  it.todo("round-trips `load` once load-all is a RemoteOperation (task 8)");
});
