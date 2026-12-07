import { describe, expect, it } from "vitest";

import "@/entities/query/lib/connectors";
import { MAX_EXPAND_DEPTH, parseConnectorExpandText } from "./expandIntent";

import { parseCommandText } from "@/entities/query/command/text";
import type { QueryTextContext } from "@/entities/query/command/text/queryTextTypes";
import type { NamedQuery } from "@/entities/query/model/namedQuery";
import { isSerializableQuery } from "@/entities/query/model/queryOrigin";
import {
  LOOKUP_LIMIT_DEFAULT,
  type RemoteQueryPlan,
} from "@/entities/query/model/remoteQuery";
import { producerFromCommands } from "@/features/scene/query-explorer/builder/producerFromCommand";


/**
 * QA10 — `<entity> +N` connector-expand grammar.
 *
 * Covers the sextet's parse + overload-resolution + cap rows. Round-trip +
 * property arms live in `serializeProducer.roundtrip.test.ts`; the resolver row
 * (durable producer shape vs the context-menu expand) is asserted here.
 *
 * `<QID> +N` lowers to ONE `remote` command carrying a `lookup` plan. The old
 * seed+expand compound is gone: a lookup always returns its root, so depth 0 is
 * the former seed and depth N the former seed+expand union, in one operation.
 */

/** The lookup plan `<QID> +N` is expected to author against the Wikidata host. */
const lookupPlan = (entityId: string, depth: 0 | 1 | 2): RemoteQueryPlan => ({
  kind: "remote",
  connectorId: "wikidata",
  sourceId: "wd-1",
  sourceName: "Wikidata",
  operation: {
    kind: "lookup",
    entity: { id: entityId, label: entityId },
    depth,
    direction: "both",
    limit: LOOKUP_LIMIT_DEFAULT,
  },
});

/** The `lookup` operation a candidate's remote command carries, if any. */
const lookupOperationOf = (
  commands: ReturnType<typeof parseCommandText>[number]["commands"]
) => {
  for (const command of commands) {
    if (command.family === "remote" && command.proposal.plan.operation.kind === "lookup") {
      return command.proposal.plan.operation;
    }
  }
  return null;
};

// A Wikidata source must be attached for the connector's `suggestCommands` to
// contribute candidates (the parser scopes connector verbs to attached sources).
const wikidataContext: QueryTextContext = {
  knownKinds: [],
  knownEdgeTypes: [],
  entities: [],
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
  selectedNodeIds: [],
  selectedEdgeKeys: [],
  namedQueries: [],
};

// Same scene but with the QID already loaded as an in-scene node — the
// loaded-node overload boundary.
const loadedNodeContext: QueryTextContext = {
  ...wikidataContext,
  entities: [{ id: "wikidata-source:Q937", label: "Albert Einstein", type: "Person" }],
};

describe("parseConnectorExpandText", () => {
  it("parses `<term> +N` into term + depth", () => {
    expect(parseConnectorExpandText("Q937 +1")).toEqual({
      term: "Q937",
      depth: 1,
      capped: false,
    });
  });

  it("accepts `+0` (seed only) as a valid, uncapped depth", () => {
    expect(parseConnectorExpandText("Q937 +0")).toEqual({
      term: "Q937",
      depth: 0,
      capped: false,
    });
  });

  it("flags depth beyond the cap as `capped` WITHOUT clamping the depth", () => {
    const parsed = parseConnectorExpandText("Q937 +3");
    // Not clamped: the requested depth (3) is preserved, only flagged.
    expect(parsed).toEqual({ term: "Q937", depth: 3, capped: true });
    expect(MAX_EXPAND_DEPTH).toBe(2);
  });

  it("does not match a `+N neighbor` traversal form (owned by the effector grammar)", () => {
    expect(parseConnectorExpandText("Person +1 neighbor")).toBeNull();
  });
});

describe("`<entity> +N` overload resolution", () => {
  it("connector-only QID `+N` lowers to ONE remote `lookup` command at depth N", () => {
    const [candidate] = parseCommandText("Q937 +1", wikidataContext);
    expect(candidate?.commands).toEqual([
      {
        family: "remote",
        proposal: expect.objectContaining({ plan: lookupPlan("Q937", 1) }),
      },
    ]);
  });

  it("does NOT emit a connector lookup candidate when the QID is a LOADED scene node", () => {
    const candidates = parseCommandText("Q937 +1", loadedNodeContext);
    // The trailing `+N` after a loaded node belongs to the `neighbors` effector
    // grammar, so the connector must defer rather than mint a remote lookup.
    expect(candidates.some((c) => lookupOperationOf(c.commands) !== null)).toBe(false);
  });

  it("`+2` is runnable with no warning; `+3` is runnable WITH a warning diagnostic", () => {
    const [okCandidate] = parseCommandText("Q937 +2", wikidataContext);
    expect(okCandidate?.disabled).toBe(false);
    expect(okCandidate?.diagnostics).toEqual([]);
    expect(lookupOperationOf(okCandidate?.commands ?? [])?.depth).toBe(2);

    const [warnCandidate] = parseCommandText("Q937 +3", wikidataContext);
    // Runnable candidate (not disabled), carrying a warning rather than being
    // dropped — the user is told the request exceeds the cap.
    expect(warnCandidate?.disabled).toBe(false);
    expect(warnCandidate?.diagnostics.some((d) => d.severity === "warning")).toBe(true);
    // The typed `lookup` operation admits only 0 | 1 | 2, so an over-cap request
    // executes at the cap. The warning above is what keeps that visible, and the
    // candidate's label states "(depth capped at 2)".
    expect(lookupOperationOf(warnCandidate?.commands ?? [])?.depth).toBe(MAX_EXPAND_DEPTH);
    expect(warnCandidate?.label).toContain(`depth capped at ${MAX_EXPAND_DEPTH}`);
  });
});

describe("`<entity> +N` durable producer shape", () => {
  it("`+1` lowers to a single remote lookup producer — no seed+expand compound", () => {
    const [candidate] = parseCommandText("Q937 +1", wikidataContext);
    const producer = producerFromCommands(candidate?.commands ?? []);
    // One operation, not a union: the lookup returns its root alongside the
    // neighbors, so there is no separate seed child to sequence against.
    expect(producer).toEqual({ kind: "remote", plan: lookupPlan("Q937", 1) });
  });

  it("the minted expand query is durable — survives the workspace-reload serialization filter", () => {
    // Reload survival: `serializeWorkspace` keeps only `isSerializableQuery`
    // queries and `hydrateWorkspace.setAll` restores them verbatim. A user-origin
    // remote lookup query passes the filter, so it re-hydrates on reload.
    const expandQuery: NamedQuery = {
      id: "wikidata:expand:Q937:d1",
      handle: "wikidataexpandq937d1",
      label: "Expand Wikidata: Q937 +1",
      origin: "user",
      producer: { kind: "remote", plan: lookupPlan("Q937", 1) },
    };
    expect(isSerializableQuery(expandQuery)).toBe(true);

    // The `+0` seed variant (a depth-0 lookup) is also durable.
    const seedQuery: NamedQuery = {
      id: "wikidata:seed:Q937",
      handle: "wikidataseedq937",
      label: "Seed Wikidata: Q937",
      origin: "user",
      producer: { kind: "remote", plan: lookupPlan("Q937", 0) },
    };
    expect(isSerializableQuery(seedQuery)).toBe(true);
  });

  it("`+0` mints a depth-0 lookup (the former seed) — same operation, no neighbors", () => {
    const [candidate] = parseCommandText("Q937 +0", wikidataContext);
    const producer = producerFromCommands(candidate?.commands ?? []);
    expect(producer).toEqual({ kind: "remote", plan: lookupPlan("Q937", 0) });
  });

  it("re-parses `Q937 +1` back into the identical durable producer (resolver row)", () => {
    const [first] = parseCommandText("Q937 +1", wikidataContext);
    const [second] = parseCommandText("Q937 +1", wikidataContext);
    // The plan the user reviewed is the plan that persists: re-parsing the same
    // phrase must land on the same producer, with no second construction path.
    expect(producerFromCommands(second?.commands ?? [])).toEqual(
      producerFromCommands(first?.commands ?? [])
    );
    expect(producerFromCommands(first?.commands ?? [])).toEqual({
      kind: "remote",
      plan: lookupPlan("Q937", 1),
    });
  });
});
