import { describe, expect, it } from "vitest";

// Register connectors so their `suggestCommands` contribute the connector-owned candidates
// that `parseCommandText` merges, e.g. Wikidata's QID paths.
import "@/entities/query/lib/connectors";

import { buildCommandIndex } from "./commandIndex";
import { splitActionPrefix } from "./parseCommandText";
import type { QueryTextContext } from "./queryTextTypes";
import { bestDoc } from "./resolveSource";

import {
  buildCommandDocuments,
  lowerCandidate,
  parseCommandText,
  searchCommandDocuments,
  searchEntityDocuments,
} from "./index";

import type { QueryCommand } from "@/entities/query/command/queryCommand";
import { selectActionBindings } from "@/entities/query/model/actionBindingSelectors";
import type { ConnectorDefinition, ConnectorId } from "@/entities/query/model/connector";
import { connectorRegistry } from "@/entities/query/model/connector";
import type { RemoteQueryPlan } from "@/entities/query/model/remoteQuery";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";


const context: QueryTextContext = {
  knownKinds: ["Person", "Document", "Company"],
  knownEdgeTypes: ["isMentioned", "authored"],
  entities: [
    { id: "n1", label: "Ada Lovelace", type: "Person" },
    { id: "n2", label: "Analytical Engine", type: "Document" },
  ],
  dataSources: [
    {
      sourceId: "proj-1",
      sourceName: "History Archive",
      connectorId: "imported",
      status: "loaded",
      nodes: 42,
      attached: true,
    },
  ],
  selectedNodeIds: ["n1"],
  selectedEdgeKeys: [],
};

// A scene with only a Wikidata source attached. Used for the QID-to-QID path
// tests, which are Wikidata-owned: the connector contributes them through
// `suggestCommands`, and it can only do so when one of its sources is attached.
const wikidataOnlyContext: QueryTextContext = {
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

describe("Fuse-backed query text commands", () => {
  it("indexes command vocabulary, ontology kinds, and selection aliases, excluding scene entities", () => {
    const docs = buildCommandDocuments(context);

    expect(docs.some((doc) => doc.id === "effect:highlight")).toBe(true);
    expect(docs.some((doc) => doc.id === "effector:neighbors")).toBe(true);
    expect(docs.some((doc) => doc.id === "kind:Person")).toBe(true);
    expect(docs.some((doc) => doc.id === "entity:n1")).toBe(false); // Excluded from global list
    expect(docs.some((doc) => doc.id === "data-source:proj-1")).toBe(true);
    expect(docs.some((doc) => doc.id === "selector:selected")).toBe(true);
  });

  it("uses searchEntityDocuments to rank exact entity matches", () => {
    const index = buildCommandIndex(context);
    const kind = searchCommandDocuments(index, "Person", "nodeKind")[0];
    const entity = searchEntityDocuments(context.entities, "Ada Lovelace", 1)[0];

    expect(kind?.item.nodeKind).toBe("Person");
    expect(entity?.entityId).toBe("n1");
    expect((kind?.score ?? 1) < 0.1).toBe(true);
  });

  it("lowers `highlight kind:Person` to one applyEffect command", () => {
    const [candidate] = parseCommandText("highlight kind:Person", context);

    expect(candidate?.disabled).toBe(false);
    expect(lowerCandidate(candidate!)).toEqual([
      {
        family: "traversal",
        kind: "applyEffect",
        source: { kind: "byKind", nodeKind: "Person" },
        effectors: [],
        action: "highlight",
        label: "highlight kind:Person",
      },
    ]);
  });

  it("maps natural text through Fuse into the same canonical command shape", () => {
    const [candidate] = parseCommandText("hide documents", context);

    expect(candidate?.disabled).toBe(false);
    expect(candidate?.commands[0]).toMatchObject({
      family: "traversal",
      kind: "applyEffect",
      source: { kind: "byKind", nodeKind: "Document" },
      action: "hide",
    });
  });

  it("routes a leading `not` as a paint command (all minus the set), not a search", () => {
    const [candidate] = parseCommandText("not Person", context);
    expect(candidate?.group).toBe("Traversal");
    expect(candidate?.disabled).toBe(false);
    expect(candidate?.commands[0]).toMatchObject({
      family: "traversal",
      kind: "applyEffect",
      source: { kind: "all" },
      effectors: [{ kind: "not", source: { kind: "byKind", nodeKind: "Person" } }],
      action: "highlight",
    });
  });

  it("routes a leading grouped `not (Kind)` as a paint command defaulting to highlight", () => {
    const [candidate] = parseCommandText("not (Document)", context);
    expect(candidate?.group).toBe("Traversal");
    expect(candidate?.commands[0]).toMatchObject({
      family: "traversal",
      kind: "applyEffect",
      source: { kind: "all" },
      action: "highlight",
      effectors: [{ kind: "not" }],
    });
  });

  it("defaults a verbless paint query to `highlight` (not hide)", () => {
    const [candidate] = parseCommandText("kind:Document", context);
    expect(candidate?.commands[0]).toMatchObject({
      source: { kind: "byKind", nodeKind: "Document" },
      action: "highlight",
    });
  });

  it("returns scene/ontology fuzzy selector candidates for previews", () => {
    const candidates = parseCommandText("highlight a", context);

    expect(candidates.length).toBeGreaterThan(1);
    expect(
      candidates.some(
        (candidate) =>
          candidate.label.includes("Ada Lovelace") ||
          candidate.label.includes("Analytical Engine")
      )
    ).toBe(
      true
    );
  });

  it("supports load project as a structural query", () => {
    const [candidate] = parseCommandText("load History", context);

    expect(candidate?.group).toBe("Structural");
    expect(candidate?.disabled).toBe(false);
    expect(candidate?.commands[0]).toEqual({
      family: "structural",
      kind: "load",
      target: {
        scope: "source",
        sourceId: "proj-1",
        sourceName: "History Archive",
      },
    });
  });

  it("parses `load all` as one all-sources load command", () => {
    const [candidate] = parseCommandText("load all", context);

    expect(candidate?.group).toBe("Structural");
    expect(candidate?.disabled).toBe(false);
    expect(candidate?.commands).toEqual([
      {
        family: "structural",
        kind: "load",
        target: { scope: "all" },
      },
    ]);
  });

  it("keeps traversal `all` distinct from `load all`", () => {
    const [candidate] = parseCommandText("label all", context);

    expect(candidate?.group).toBe("Traversal");
    expect(candidate?.commands[0]).toMatchObject({
      family: "traversal",
      kind: "applyEffect",
      source: { kind: "all" },
    });
  });

  it("parses `attach <project>` to a structural attach command (A9)", () => {
    const [candidate] = parseCommandText("attach History", context);

    expect(candidate?.group).toBe("Structural");
    expect(candidate?.disabled).toBe(false);
    expect(candidate?.commands[0]).toEqual({
      family: "structural",
      kind: "attach",
      sourceId: "proj-1",
      sourceName: "History Archive",
      connectorId: "imported",
    });
  });

  it("disables `attach` when no project matches (A9)", () => {
    const [candidate] = parseCommandText("attach zzznomatch", context);
    expect(candidate?.disabled).toBe(true);
    expect(candidate?.commands).toHaveLength(0);
  });

  it("parses `detach <project>` to a structural detach command (QA3, detach's the inverse of attach)", () => {
    const [candidate] = parseCommandText("detach History", context);

    expect(candidate?.group).toBe("Structural");
    expect(candidate?.disabled).toBe(false);
    expect(candidate?.commands[0]).toEqual({
      family: "structural",
      kind: "detach",
      sourceId: "proj-1",
    });
  });

  it("disables `detach` when no project matches (QA3)", () => {
    const [candidate] = parseCommandText("detach zzznomatch", context);
    expect(candidate?.disabled).toBe(true);
    expect(candidate?.commands).toHaveLength(0);
  });

  it("also parses `disconnect <project>` as a detach command (VERB_TABLE alias)", () => {
    const [candidate] = parseCommandText("disconnect History", context);

    expect(candidate?.commands[0]).toEqual({
      family: "structural",
      kind: "detach",
      sourceId: "proj-1",
    });
  });

  // `semantic` is connector-neutral grammar authoring a source-agnostic sink, deliberately not
  // a connector-contributed candidate (a contributed one previously outranked and collapsed the fan-out).
  it("authors a source-agnostic sink for an explicit `semantic` verb", () => {
    const [candidate] = parseCommandText("semantic early computing", context);

    expect(candidate?.commands[0]).toMatchObject({
      family: "traversal",
      kind: "applyEffect",
      action: "attract",
      producer: { kind: "sink", text: "early computing", scope: "attached-scene" },
    });
  });

  it("names no source in the sink, even with one attached connector in context", () => {
    const [candidate] = parseCommandText("semantic early computing", context);

    expect(JSON.stringify(candidate?.commands[0])).not.toContain("imported");
    expect(JSON.stringify(candidate?.commands[0])).not.toContain("proj-1");
  });

  // `attract` binds a parsed source; it no longer falls back to a sink when that
  // source fails to parse. That fallback made every typo'd traversal silently
  // become an embedding search.
  it("does not mint a sink from an `attract` whose source does not parse", () => {
    const [candidate] = parseCommandText("attract early computing", context);

    expect(candidate?.commands).toEqual([]);
    expect(candidate?.disabled).toBe(true);
  });

  // A connector only contributes `suggestCommands` candidates when one of ITS
  // sources is attached — otherwise every registered connector's verbs leak into
  // every scene. Wikidata owns the QID path verb, so a scene with only an imported
  // file must offer nothing for a QID phrase.
  it("does not offer a connector's verbs when none of its sources are attached", () => {
    const candidates = parseCommandText("Q42 to Q21", context);

    expect(
      candidates.some((candidate) =>
        candidate.commands.some((command) => command.family === "remote")
      )
    ).toBe(false);
  });

  it("gates `load` to sources whose connector declares the capability (CR)", () => {
    // Register a dummy connector that does not declare the "load" capability
    const dummyConnector: ConnectorDefinition = {
      id: "dummy-no-load" as ConnectorId,
      label: "Dummy No Load",
      materialization: "client-fetch",
      defaultSceneEntry: "none",
      capabilities: new Set(["seed"]),
      ownsNode: () => false,
      supportsRemoteOperation: (operation) => operation === "lookup",
      executeRemoteQuery: async () => ({
        descriptor: { id: "dummy", plan: {} as RemoteQueryPlan },
        payload: { nodes: [], links: [] },
        inSceneIds: new Set<string>(),
        materializableIds: new Set<string>(),
      }),
    };
    connectorRegistry.register(dummyConnector);

    const dummyContext: QueryTextContext = {
      ...context,
      dataSources: [
        {
          sourceId: "dummy-1",
          sourceName: "Dummy Source",
          connectorId: "dummy-no-load" as ConnectorId,
          status: "loaded",
        },
      ],
    };
    const loadCommands = parseCommandText("load Dummy", dummyContext).flatMap(
      (candidate) => candidate.commands
    );
    expect(
      loadCommands.some((c) => c.family === "structural" && c.kind === "load")
    ).toBe(false);
  });

  it("lowers a neighbors effector into a runnable applyEffect command", () => {
    const [candidate] = parseCommandText("highlight kind:Person +1 neighbor", context);

    expect(candidate?.disabled).toBe(false);
    expect(candidate?.commands[0]).toMatchObject({
      family: "traversal",
      kind: "applyEffect",
      source: { kind: "byKind", nodeKind: "Person" },
      effectors: [{ kind: "neighbors", depth: 1, direction: "both" }],
      action: "highlight",
    });
  });

  it("lowers `dim not selected` to dim over `all` minus the selection (regression)", () => {
    // Previously parseSource matched the operand `selected` and ignored `not`,
    // mis-lowering this to `dim selected`. Set-ops are now stripped first and
    // the positive source defaults to `all`.
    const [candidate] = parseCommandText("dim not selected", context);

    expect(candidate?.disabled).toBe(false);
    expect(candidate?.commands[0]).toMatchObject({
      family: "traversal",
      kind: "applyEffect",
      source: { kind: "all" },
      action: "dim",
      effectors: [{ kind: "not", source: { kind: "byId", ids: ["n1"] } }],
    });
  });

  it("keeps `not selected` enabled with an empty selection (no-op, not an error)", () => {
    const emptySelection: QueryTextContext = {
      ...context,
      selectedNodeIds: [],
    };
    const [candidate] = parseCommandText("dim not selected", emptySelection);

    expect(candidate?.disabled).toBe(false);
    expect(candidate?.commands[0]).toMatchObject({
      action: "dim",
      effectors: [{ kind: "not", source: { kind: "byId", ids: [] } }],
    });
  });

  it("lowers `highlight kind:Person +1 neighbor not selected` to ordered effectors", () => {
    const [candidate] = parseCommandText(
      "highlight kind:Person +1 neighbor not selected",
      context
    );

    expect(candidate?.disabled).toBe(false);
    expect(candidate?.commands[0]).toMatchObject({
      family: "traversal",
      kind: "applyEffect",
      source: { kind: "byKind", nodeKind: "Person" },
      action: "highlight",
      effectors: [
        { kind: "neighbors", depth: 1, direction: "both" },
        { kind: "not", source: { kind: "byId", ids: ["n1"] } },
      ],
    });
  });

  it("parses neighbor depth + direction params (no hardcoded +1/both)", () => {
    const [candidate] = parseCommandText("highlight kind:Person +2 neighbor out", context);

    expect(candidate?.disabled).toBe(false);
    expect(candidate?.commands[0]).toMatchObject({
      family: "traversal",
      source: { kind: "byKind", nodeKind: "Person" },
      effectors: [{ kind: "neighbors", depth: 2, direction: "out" }],
    });
  });

  it("lowers a parenthesized group to a derive()-wrapped set-op (non-neighbors)", () => {
    // The canonical "everything that is NOT a neighbor of n1" expression.
    const [candidate] = parseCommandText(
      "all not (entity:n1 +1 neighbor)",
      context
    );

    expect(candidate?.disabled).toBe(false);
    expect(candidate?.commands[0]).toMatchObject({
      family: "traversal",
      action: "highlight",
      source: { kind: "all" },
      effectors: [
        {
          kind: "not",
          source: {
            kind: "derive",
            source: { kind: "byId", ids: ["n1"] },
            effectors: [{ kind: "neighbors", depth: 1, direction: "both" }],
          },
        },
      ],
    });
  });

  it("preserves author order of effectors (reordering changes the pipeline)", () => {
    const kinds = (input: string): string[] => {
      const command = parseCommandText(input, context)[0]?.commands[0];
      return command?.family === "traversal" && command.kind === "applyEffect"
        ? (command.effectors ?? []).map((effector) => effector.kind)
        : [];
    };

    expect(kinds("highlight kind:Person +1 neighbor not selected")).toEqual([
      "neighbors",
      "not",
    ]);
    expect(kinds("highlight kind:Person not selected +1 neighbor")).toEqual([
      "not",
      "neighbors",
    ]);
  });

  it("disables a candidate with an unclosed group", () => {
    const [candidate] = parseCommandText(
      "select all not (entity:n1 +1 neighbor",
      context
    );

    expect(candidate?.disabled).toBe(true);
    expect(
      candidate?.diagnostics.some((d) => d.message.includes("Unclosed"))
    ).toBe(true);
  });

  it("does not mutate stores while parsing", () => {
    useNamedQueryStore.getState().clear();

    parseCommandText("highlight kind:Person", context);

    expect(selectActionBindings(useNamedQueryStore.getState().queries)).toHaveLength(0);
  });
});

describe("literal `<action>:` prefix", () => {
  const cmd = (text: string, ctx: QueryTextContext = context) =>
    parseCommandText(text, ctx)[0]?.commands[0];

  it("lowers `highlight: kind:Person` to the verbless body with action highlight", () => {
    const [candidate] = parseCommandText("highlight: kind:Person", context);

    expect(candidate?.disabled).toBe(false);
    expect(candidate?.commands[0]).toMatchObject({
      family: "traversal",
      kind: "applyEffect",
      source: { kind: "byKind", nodeKind: "Person" },
      action: "highlight",
    });
    expect(
      candidate?.diagnostics.some((d) => d.message.includes("No effect was explicit"))
    ).toBe(false);
  });

  it("lowers `dim: not Person` to dim over `all` minus the kind", () => {
    expect(cmd("dim: not Person")).toMatchObject({
      family: "traversal",
      kind: "applyEffect",
      source: { kind: "all" },
      action: "dim",
      effectors: [{ kind: "not", source: { kind: "byKind", nodeKind: "Person" } }],
    });
  });

  it("lowers `select: kind:Person -authored-> kind:Document` to a label edgePattern", () => {
    const command = cmd("label: kind:Person -authored-> kind:Document");
    expect(command).toMatchObject({
      family: "traversal",
      kind: "applyEffect",
      action: "label",
      source: {
        kind: "edgePattern",
        from: { kind: "byKind", nodeKind: "Person" },
        direction: "out",
        edgeType: "authored",
        to: { kind: "byKind", nodeKind: "Document" },
      },
    });
  });

  it("tolerates whitespace around the colon: `highlight :` and `highlight:`", () => {
    expect(cmd("highlight : kind:Person")).toMatchObject({ action: "highlight" });
    expect(cmd("highlight:kind:Person")).toMatchObject({ action: "highlight" });
  });

  it("keeps inline `highlight kind:Person` (no colon) byte-identical", () => {
    expect(cmd("highlight kind:Person")).toEqual({
      family: "traversal",
      kind: "applyEffect",
      source: { kind: "byKind", nodeKind: "Person" },
      effectors: [],
      action: "highlight",
      label: "highlight kind:Person",
    });
  });

  it("keeps verbless `kind:Person` defaulting to highlight (regression)", () => {
    expect(cmd("kind:Person")).toMatchObject({
      source: { kind: "byKind", nodeKind: "Person" },
      action: "highlight",
    });
  });

  it("keeps `not Person` routing + defaulting to highlight (regression)", () => {
    expect(cmd("not Person")).toMatchObject({
      source: { kind: "all" },
      action: "highlight",
      effectors: [{ kind: "not", source: { kind: "byKind", nodeKind: "Person" } }],
    });
  });

  it("splitActionPrefix splits an action colon and leaves `kind:` untouched", () => {
    expect(splitActionPrefix("highlight: @x")).toEqual({
      action: "highlight",
      body: "@x",
    });
    expect(splitActionPrefix("kind:Person")).toEqual({
      action: undefined,
      body: "kind:Person",
    });
  });
});

describe("@handle references", () => {
  const refContext: QueryTextContext = {
    ...context,
    namedQueries: [
      { handle: "rag", id: "q-rag", resultId: "query:rag:hits" },
      { handle: "ada", id: "q-ada", resultId: "named:q-ada" },
    ],
  };

  it("lowers `@handle` to byQueryResult(resultId)", () => {
    const command = parseCommandText("highlight @rag", refContext)[0]?.commands[0];
    expect(command).toMatchObject({
      family: "traversal",
      kind: "applyEffect",
      source: { kind: "byQueryResult", queryId: "query:rag:hits" },
      action: "highlight",
    });
  });

  it("disables the candidate and diagnoses an unknown handle", () => {
    const [candidate] = parseCommandText("highlight @missing", refContext);
    expect(candidate?.disabled).toBe(true);
    expect(
      candidate?.diagnostics.some((d) => d.message.includes("Unknown query"))
    ).toBe(true);
    expect(candidate?.commands).toHaveLength(0);
  });

  it("nests a ref through a set-op group: `@a or (@b and kind:X)`", () => {
    const command = parseCommandText(
      "dim @ada or (@rag and kind:Person)",
      refContext
    )[0]?.commands[0];
    expect(command?.family).toBe("traversal");
    if (command?.family !== "traversal" || command.kind !== "applyEffect") {
      throw new Error("expected an applyEffect traversal command");
    }
    expect(command.source).toMatchObject({
      kind: "byQueryResult",
      queryId: "named:q-ada",
    });
    expect(command.effectors).toEqual([
      {
        kind: "or",
        source: {
          kind: "derive",
          source: { kind: "byQueryResult", queryId: "query:rag:hits" },
          effectors: [{ kind: "and", source: { kind: "byKind", nodeKind: "Person" } }],
        },
      },
    ]);
  });
});

describe("prefix-free (natural) kinds in set-ops", () => {
  it("resolves bare kinds inside a group: `not (Person or Document)`", () => {
    const command = parseCommandText("label not (Person or Document)", context)[0]
      ?.commands[0];
    if (command?.family !== "traversal" || command.kind !== "applyEffect") {
      throw new Error("expected an applyEffect traversal command");
    }
    expect(command.source).toEqual({ kind: "all" });
    expect(command.effectors).toEqual([
      {
        kind: "not",
        source: {
          kind: "derive",
          source: { kind: "byKind", nodeKind: "Person" },
          effectors: [{ kind: "or", source: { kind: "byKind", nodeKind: "Document" } }],
        },
      },
    ]);
  });

  it("bare `Person and Document` lowers to a byKind source + `and` effector", () => {
    const command = parseCommandText("label Person and Document", context)[0]
      ?.commands[0];
    if (command?.family !== "traversal" || command.kind !== "applyEffect") {
      throw new Error("expected an applyEffect traversal command");
    }
    expect(command.source).toMatchObject({ kind: "byKind", nodeKind: "Person" });
    expect(command.effectors).toEqual([
      { kind: "and", source: { kind: "byKind", nodeKind: "Document" } },
    ]);
  });
});

describe("edge predicates (has:)", () => {
  it("lowers `has:isMentioned` to a byEdge source", () => {
    const command = parseCommandText("label has:isMentioned", context)[0]
      ?.commands[0];
    if (command?.family !== "traversal" || command.kind !== "applyEffect") {
      throw new Error("expected an applyEffect traversal command");
    }
    expect(command.source).toEqual({
      kind: "byEdge",
      edgeType: "isMentioned",
      direction: "both",
    });
  });

  it("`Person not has:isMentioned` → byKind source minus the edge set", () => {
    const command = parseCommandText("label Person not has:isMentioned", context)[0]
      ?.commands[0];
    if (command?.family !== "traversal" || command.kind !== "applyEffect") {
      throw new Error("expected an applyEffect traversal command");
    }
    expect(command.source).toMatchObject({ kind: "byKind", nodeKind: "Person" });
    expect(command.effectors).toEqual([
      {
        kind: "not",
        source: { kind: "byEdge", edgeType: "isMentioned", direction: "both" },
      },
    ]);
  });

  it("disables an unknown edge type with a diagnostic", () => {
    const [candidate] = parseCommandText("label has:bogus", context);
    expect(candidate?.disabled).toBe(true);
    expect(
      candidate?.diagnostics.some((d) => d.message.includes("Unknown edge type"))
    ).toBe(true);
  });
});

describe("bracket predicates", () => {
  it("lowers `highlight Person[year>2020]` to a derive with a filter effector", () => {
    const [candidate] = parseCommandText("highlight Person[year>2020]", context);

    expect(candidate?.disabled).toBe(false);
    expect(candidate?.commands[0]).toMatchObject({
      family: "traversal",
      kind: "applyEffect",
      action: "highlight",
      source: {
        kind: "derive",
        source: { kind: "byKind", nodeKind: "Person" },
        effectors: [{ kind: "filter", attr: "year", op: ">", value: "2020" }],
      },
    });
  });

  it("carries multiple comma-separated clauses as ordered filter effectors", () => {
    const command = parseCommandText(
      'highlight Person[year>2020, role="founder"]',
      context
    )[0]?.commands[0];
    if (command?.family !== "traversal" || command.kind !== "applyEffect") {
      throw new Error("expected an applyEffect traversal command");
    }
    expect(command.source).toEqual({
      kind: "derive",
      source: { kind: "byKind", nodeKind: "Person" },
      effectors: [
        { kind: "filter", attr: "year", op: ">", value: "2020" },
        { kind: "filter", attr: "role", op: "=", value: "founder" },
      ],
    });
  });

  it("narrows a set-op operand through a derive: `dim all and Person[name~\"Ada\"]`", () => {
    const command = parseCommandText(
      'dim all and Person[name~"Ada"]',
      context
    )[0]?.commands[0];
    if (command?.family !== "traversal" || command.kind !== "applyEffect") {
      throw new Error("expected an applyEffect traversal command");
    }
    expect(command.source).toEqual({ kind: "all" });
    expect(command.effectors).toEqual([
      {
        kind: "and",
        source: {
          kind: "derive",
          source: { kind: "byKind", nodeKind: "Person" },
          effectors: [{ kind: "filter", attr: "name", op: "~", value: "Ada" }],
        },
      },
    ]);
  });

  // Lane D finding 2: a predicate with no selector in front of it narrows EVERY node, the
  // way `dim not selected` already defaults its missing positive source to `all`. It used to
  // lower to a row with no command at all.
  it.each([
    ["highlight [community_name = \"EPUB Bible Import\"]", "highlight"],
    ["dim [year > 2020]", "dim"],
  ])("defaults a selector-less `%s` to all nodes", (text, action) => {
    const [candidate] = parseCommandText(text, context);
    expect(candidate?.disabled).toBe(false);
    const command = candidate?.commands[0];
    expect(command).toMatchObject({ family: "traversal", kind: "applyEffect", action });
    if (command?.family !== "traversal" || command.kind !== "applyEffect") throw new Error("expected applyEffect");
    expect(command.source).toMatchObject({ kind: "derive", source: { kind: "all" } });
  });

  it("a bare predicate with no verb at all highlights every node that matches", () => {
    const [candidate] = parseCommandText('[community_name = "EPUB Bible Import"]', context);
    expect(candidate?.commands[0]).toMatchObject({
      family: "traversal",
      kind: "applyEffect",
      action: "highlight",
      source: {
        kind: "derive",
        source: { kind: "all" },
        effectors: [{ kind: "filter", attr: "community_name", op: "=", value: "EPUB Bible Import" }],
      },
    });
  });

  it("disables a candidate when a clause has no operator", () => {
    const [candidate] = parseCommandText("highlight Person[year]", context);

    expect(candidate?.disabled).toBe(true);
    expect(
      candidate?.diagnostics.some((d) => d.message.includes("Invalid predicate"))
    ).toBe(true);
    expect(candidate?.commands).toHaveLength(0);
  });
});

describe("edge patterns (arrows)", () => {
  // The base context's knownEdgeTypes don't include `alignedTo`; a typed arrow
  // against it would be diagnosed as unknown and disabled. These tests exercise
  // the structural lowering, so they use a context that knows `alignedTo`.
  const edgeContext: QueryTextContext = {
    ...context,
    knownKinds: [...context.knownKinds!, "Character", "MoralAlignment"],
    knownEdgeTypes: [...context.knownEdgeTypes!, "alignedTo"],
  };
  const sourceOf = (text: string) => {
    const command = parseCommandText(text, edgeContext)[0]?.commands[0];
    if (command?.family !== "traversal" || command.kind !== "applyEffect") {
      throw new Error(`expected an applyEffect traversal command for: ${text}`);
    }
    return command.source;
  };

  it("lowers `highlight Character -- MoralAlignment` to a both-direction edgePattern", () => {
    const [candidate] = parseCommandText(
      "highlight Character -- MoralAlignment",
      edgeContext
    );

    expect(candidate?.disabled).toBe(false);
    expect(candidate?.commands[0]).toMatchObject({
      family: "traversal",
      kind: "applyEffect",
      action: "highlight",
      source: {
        kind: "edgePattern",
        from: { kind: "byKind", nodeKind: "Character" },
        direction: "both",
        edgeType: undefined,
        to: { kind: "byKind", nodeKind: "MoralAlignment" },
      },
    });
  });

  it("reads `-->` as out and `<--` as in", () => {
    expect(sourceOf("highlight Character --> MoralAlignment")).toMatchObject({
      kind: "edgePattern",
      direction: "out",
    });
    expect(sourceOf("highlight Character <-- MoralAlignment")).toMatchObject({
      kind: "edgePattern",
      direction: "in",
    });
  });

  it("carries the typed edge in `-alignedTo->`", () => {
    expect(
      sourceOf("highlight Character -alignedTo-> MoralAlignment")
    ).toMatchObject({
      kind: "edgePattern",
      direction: "out",
      edgeType: "alignedTo",
    });
  });

  it("applies the LEFT endpoint's own predicate to `from` (corrected integration)", () => {
    expect(
      sourceOf('highlight Character[era="modern"] -alignedTo-> MoralAlignment')
    ).toEqual({
      kind: "edgePattern",
      direction: "out",
      edgeType: "alignedTo",
      from: {
        kind: "derive",
        source: { kind: "byKind", nodeKind: "Character" },
        effectors: [{ kind: "filter", attr: "era", op: "=", value: "modern" }],
      },
      to: { kind: "byKind", nodeKind: "MoralAlignment" },
    });
  });

  it("applies the RIGHT endpoint's predicate to `to`, never to the subject", () => {
    expect(
      sourceOf('highlight Character -alignedTo-> MoralAlignment[tier="major"]')
    ).toEqual({
      kind: "edgePattern",
      direction: "out",
      edgeType: "alignedTo",
      from: { kind: "byKind", nodeKind: "Character" },
      to: {
        kind: "derive",
        source: { kind: "byKind", nodeKind: "MoralAlignment" },
        effectors: [{ kind: "filter", attr: "tier", op: "=", value: "major" }],
      },
    });
  });

  it("disables an ambiguous `<-x->` pattern with a diagnostic", () => {
    const [candidate] = parseCommandText("highlight Person <-x-> Document", context);

    expect(candidate?.disabled).toBe(true);
    expect(candidate?.commands).toHaveLength(0);
    expect(
      candidate?.diagnostics.some((d) =>
        d.message.includes("Ambiguous edge direction")
      )
    ).toBe(true);
  });

  it("diagnoses an unknown edge type against a populated knownEdgeTypes", () => {
    const [candidate] = parseCommandText("highlight Person -bogus-> Document", context);

    expect(candidate?.disabled).toBe(true);
    expect(candidate?.commands).toHaveLength(0);
    expect(
      candidate?.diagnostics.some((d) => d.message === 'Unknown edge type "bogus".')
    ).toBe(true);
  });

  it("keeps trailing `+N neighbor` out of the right endpoint", () => {
    const command = parseCommandText(
      "highlight Character --> MoralAlignment +1 neighbor",
      edgeContext
    )[0]?.commands[0];
    if (command?.family !== "traversal" || command.kind !== "applyEffect") {
      throw new Error("expected an applyEffect traversal command");
    }

    expect(command.source).toMatchObject({
      kind: "edgePattern",
      to: { kind: "byKind", nodeKind: "MoralAlignment" },
    });
    expect(command.effectors).toEqual([
      { kind: "neighbors", depth: 1, direction: "both" },
    ]);
  });

  it("leaves arrow-free queries on the unchanged path (regression)", () => {
    expect(sourceOf("highlight kind:Person")).toEqual({
      kind: "byKind",
      nodeKind: "Person",
    });

    const dimmed = parseCommandText("dim not selected", context)[0]?.commands[0];
    expect(dimmed).toMatchObject({ action: "dim", source: { kind: "all" } });

    expect(sourceOf("highlight Person[year>2020]")).toEqual({
      kind: "derive",
      source: { kind: "byKind", nodeKind: "Person" },
      effectors: [{ kind: "filter", attr: "year", op: ">", value: "2020" }],
    });
  });

  // The QID path verb is Wikidata-owned: the connector contributes it through
  // `suggestCommands` as a fully-resolved `remote` proposal carrying a `path`
  // operation. The parser hardcodes none of this shape.
  const pathPlan = (candidate: { commands: QueryCommand[] } | undefined) => {
    const command = candidate?.commands[0];
    if (command?.family !== "remote") {
      throw new Error("expected a remote path command");
    }
    return command.proposal.plan;
  };

  it("parses `fetch path Q42 to Q21` syntax to a remote path plan", () => {
    const [candidate] = parseCommandText("fetch path Q42 to Q21", wikidataOnlyContext);
    expect(candidate?.group).toBe("Structural");
    expect(candidate?.disabled).toBe(false);
    expect(pathPlan(candidate)).toMatchObject({
      kind: "remote",
      connectorId: "wikidata",
      sourceId: "wd-1",
      operation: {
        kind: "path",
        sources: [{ id: "Q42", label: "Q42" }],
        targets: [{ id: "Q21", label: "Q21" }],
      },
    });
  });

  it("parses `fetch path: Q42 to Q21` to the same remote path plan", () => {
    const [candidate] = parseCommandText("fetch path: Q42 to Q21", wikidataOnlyContext);
    expect(candidate?.group).toBe("Structural");
    expect(candidate?.disabled).toBe(false);
    expect(pathPlan(candidate).operation).toEqual({
      kind: "path",
      sources: [{ id: "Q42", label: "Q42" }],
      targets: [{ id: "Q21", label: "Q21" }],
    });
  });

  it("parses a terminal quoted path phrase as semantic intent", () => {
    const [candidate] = parseCommandText('fetch path Q42 to Q21 "science fiction"', wikidataOnlyContext);
    expect(candidate?.group).toBe("Structural");
    expect(candidate?.disabled).toBe(false);
    expect(pathPlan(candidate).operation).toMatchObject({
      kind: "path",
      semantic: { intent: "science fiction" },
    });
    expect(candidate?.chips).toContainEqual({ kind: "query", label: '"science fiction"' });
  });

  it("treats about inside terminal quotes as literal semantic intent text", () => {
    const [candidate] = parseCommandText('fetch path: Q42 to Q21 "about literature"', wikidataOnlyContext);
    expect(pathPlan(candidate).operation).toMatchObject({
      kind: "path",
      semantic: { intent: "about literature" },
    });
  });

  // Plain `path A to B` is the local path verb (#238).
  it("parses the bare `path Q42 to Q21` form to a local path query", () => {
    const localContext: QueryTextContext = {
      ...context,
      entities: [
        { id: "Q42", label: "Q42", type: "Person" },
        { id: "Q21", label: "Q21", type: "Location" },
      ],
    };
    const [candidate] = parseCommandText("path Q42 to Q21", localContext);
    expect(candidate?.disabled).toBe(false);
    expect(candidate?.commands[0]).toMatchObject({
      family: "traversal",
      kind: "applyEffect",
      source: {
        kind: "path",
        stops: [
          { kind: "byId", ids: ["Q42"] },
          { kind: "byId", ids: ["Q21"] },
        ],
      },
    });
  });

  // The `path <A> to <B>` template is in the command vocabulary so the flagship construct is findable.
  it("indexes a discoverable `path <A> to <B>` template", () => {
    const index = buildCommandIndex(context);
    const hit = searchCommandDocuments(index, "path", "template")[0];
    expect(hit?.item.id).toBe("template:path");
  });
});

// Lane D finding 2: `match` reads as `highlight` (users coming from other query tools reach
// for it), with no "No effect was explicit" warning since it IS explicit.
describe("`match` is a synonym of `highlight`", () => {
  it("`match [community_name = \"EPUB Bible Import\"]` highlights every matching node", () => {
    const [candidate] = parseCommandText('match [community_name = "EPUB Bible Import"]', context);
    expect(candidate?.disabled).toBe(false);
    expect(candidate?.commands[0]).toMatchObject({
      family: "traversal",
      kind: "applyEffect",
      action: "highlight",
      source: {
        kind: "derive",
        source: { kind: "all" },
        effectors: [{ kind: "filter", attr: "community_name", op: "=", value: "EPUB Bible Import" }],
      },
    });
    expect(candidate?.diagnostics.map((d) => d.message).join(" ")).not.toMatch(/No effect was explicit/);
  });

  it("`match kind:Person` and `match: Person` read like their highlight twins", () => {
    expect(parseCommandText("match kind:Person", context)[0]?.commands[0]).toMatchObject({
      action: "highlight",
      source: { kind: "byKind", nodeKind: "Person" },
    });
    expect(parseCommandText("match: Person", context)[0]?.commands[0]).toMatchObject({
      action: "highlight",
      source: { kind: "byKind", nodeKind: "Person" },
    });
  });

  it("a word that merely starts with `match` is not the verb", () => {
    expect(parseCommandText("matchbox", context)[0]?.commands[0]).not.toMatchObject({
      action: "highlight",
      source: { kind: "derive" },
    });
  });
});

// Review M1: the row's own sentence (also the palette footer's) says what runs, in plain words.
describe("parser row hints", () => {
  it("a runnable row says what it will do", () => {
    const [candidate] = parseCommandText("highlight all [type = code]", context);
    expect(candidate?.hint).toBe("Highlight every node where type is code");
    expect(parseCommandText("hide kind:Person", context)[0]?.hint).toBe("Hide every Person");
  });

  it("a row that can't run says why, not \"Preview only\"", () => {
    const [candidate] = parseCommandText("highlight Person[year]", context);
    expect(candidate?.disabled).toBe(true);
    expect(candidate?.hint).toBe('Can\'t run yet. Add a comparison to "year", like [year = value].');
  });

  it("no row hint uses engine jargon", () => {
    for (const text of ["highlight all", "hide Person[year]", "dim not selected"]) {
      for (const candidate of parseCommandText(text, context)) {
        expect(candidate.hint ?? "").not.toMatch(/Traversal command|Preview only/);
      }
    }
  });
});

// N1: a leading lens verb whose remainder fuzzy-matches a scene kind silently ran the wrong
// effect. Root cause: `bestDoc`'s nodeKind fuzzy match had no confidence floor, so "sum" (from
// "Dim Sum") resolved to `kind:human` through Fuse's location-agnostic search.
describe("N1. A leading lens verb whose remainder fuzzy-matches a scene kind silently runs the wrong effect", () => {
  // No entities: the concern here is the nodeKind fuzzy match specifically (N1's repro has no
  // entity that would coincidentally fuzzy-match "sum" either); entities are irrelevant to it
  // and the base fixture's "Analytical Engine" is a distracting, unrelated near-match for it.
  const kindContext: QueryTextContext = {
    ...context,
    knownKinds: ["Person", "human", "film"],
    entities: [],
  };
  const docs = buildCommandDocuments(kindContext);

  describe("bestDoc's nodeKind confidence floor", () => {
    it('does not resolve "sum" to kind "human" (an unrelated fragment, not a typo)', () => {
      expect(bestDoc(docs, "nodeKind", "sum")).toBeNull();
    });

    it('still resolves a real near-typo, "persn", to kind "Person"', () => {
      expect(bestDoc(docs, "nodeKind", "persn")?.nodeKind).toBe("Person");
    });

    it('still resolves the exact kind word "human"', () => {
      expect(bestDoc(docs, "nodeKind", "human")?.nodeKind).toBe("human");
    });

    it('still resolves "Film" case-insensitively to kind "film"', () => {
      expect(bestDoc(docs, "nodeKind", "Film")?.nodeKind).toBe("film");
    });
  });

  describe("`dim sum` never lowers to a runnable dim-every-human command", () => {
    const dimCommandsFor = (text: string) =>
      parseCommandText(text, kindContext)
        .flatMap((c) => c.commands)
        .filter(
          (cmd): cmd is Extract<QueryCommand, { family: "traversal"; kind: "applyEffect" }> =>
            cmd.family === "traversal" && cmd.kind === "applyEffect" && cmd.action === "dim"
        );

    it('"Dim Sum" produces no runnable dim command at all', () => {
      expect(dimCommandsFor("Dim Sum")).toEqual([]);
    });

    it('"dim kind:human" (explicit grammar) still runs', () => {
      expect(dimCommandsFor("dim kind:human")[0]).toMatchObject({
        source: { kind: "byKind", nodeKind: "human" },
      });
    });

    it('"dim human" (bare kind word) still runs', () => {
      expect(dimCommandsFor("dim human")[0]).toMatchObject({
        source: { kind: "byKind", nodeKind: "human" },
      });
    });
  });

  it('"highlight [type = film]" still runs', () => {
    const [candidate] = parseCommandText("highlight [type = film]", kindContext);
    expect(candidate?.disabled).toBe(false);
    expect(candidate?.commands[0]).toMatchObject({
      family: "traversal",
      kind: "applyEffect",
      action: "highlight",
    });
  });

  it('"hide Person" still runs', () => {
    const [candidate] = parseCommandText("hide Person", kindContext);
    expect(candidate?.disabled).toBe(false);
    expect(candidate?.commands[0]).toMatchObject({
      family: "traversal",
      kind: "applyEffect",
      action: "hide",
      source: { kind: "byKind", nodeKind: "Person" },
    });
  });
});

// N1 (round 3): every parsed row carries how its source was read off the text, and a fuzzy
// guess can't act unpicked. A realistic scene, where short words fuzzy-match real labels.
describe("N1 (round 3). Parsed rows carry their source resolution", () => {
  const realistic: QueryTextContext = {
    knownKinds: ["human", "film", "musical group", "tv series", "war", "show", "Person"],
    entities: [
      { id: "Q37030", label: "Samuel Beckett", type: "human" },
      { id: "Q244441", label: "Pete Seeger", type: "human" },
      { id: "Q8573", label: "Sun Yat-sen", type: "human" },
      { id: "Q181795", label: "Sunset Boulevard", type: "film" },
      { id: "Q211372", label: "Some Like It Hot", type: "film" },
      { id: "Q1156215", label: "Decca Records", type: "record label" },
      { id: "Q151", label: "All Quiet on the Western Front", type: "film" },
    ],
    dataSources: [],
    selectedNodeIds: [],
    selectedEdgeKeys: [],
    isKindHidden: () => false,
  };

  const primary = (input: string) =>
    parseCommandText(input, realistic).find((c) => c.id === `text:primary:${input}`);

  it.each<[string, string]>([
    ["dim kind:human", "explicit"],
    ["highlight [type = film]", "explicit"],
    ["hide all", "explicit"],
    ["hide everything", "explicit"],
    ["dim not selected", "explicit"],
    ["hide Samuel Beckett (Q37030)", "explicit"],
    ["dim human", "exact"],
    ["dim humans", "exact"],
    ["hide Person", "exact"],
    ["hide tv series", "exact"],
    ["dim Samuel Beckett", "exact"],
    ["dim All Quiet on the Western Front", "exact"],
    ["hide persn", "typo"],
    ["hide fim", "typo"],
    ["dim human +1 neighbor in", "exact"],
    ["highlight all +2 neighbors out", "explicit"],
  ])("`%s` is %s", (input, resolution) => {
    const row = primary(input);
    expect(row?.disabled).toBe(false);
    expect(row?.resolution).toBe(resolution);
  });

  it("a typed positive source that fails to resolve widens to `all` only as a guess", () => {
    const row = primary("dim the lights and everything");
    expect(row?.disabled).toBe(false);
    expect(row?.resolution).toBe("fuzzy");
    expect(primary("dim not selected")?.resolution).toBe("explicit");
  });

  it.each(["Dim Sum", "Hide and Seek", "Label Records", "hide all quiet on the western"])(
    "`%s` resolves only to a fuzzy guess",
    (input) => {
      const runnable = parseCommandText(input, realistic).filter(
        (c) => !c.disabled && c.commands.length > 0 && c.id.startsWith("text:")
      );
      expect(runnable.length).toBeGreaterThan(0);
      for (const row of runnable) expect(row.resolution).toBe("fuzzy");
    }
  );

  it.each(["Attract Mode", "Hide Nothing", "Hide Turing"])(
    "`%s` never fuzzy-matches a selector",
    (input) => {
      const rows = parseCommandText(input, realistic);
      expect(rows.some((c) => c.id.startsWith("text:selector:"))).toBe(false);
      expect(
        rows.some((c) =>
          c.commands.some(
            (command) => command.family === "traversal" && "source" in command && command.source?.kind === "all"
          )
        )
      ).toBe(false);
    }
  );

  it("a fuzzy row sorts after a sure row of the same confidence", () => {
    // "dim Samuel Beckett" is exact; its fuzzy entity variants (other names Fuse finds) sort after.
    const rows = parseCommandText("dim Samuel Beckett", realistic).filter((c) => !c.disabled);
    const firstFuzzy = rows.findIndex((c) => c.resolution === "fuzzy");
    const lastSure = rows.map((c) => c.resolution !== "fuzzy").lastIndexOf(true);
    if (firstFuzzy >= 0) expect(lastSure).toBeLessThan(firstFuzzy);
  });

  describe("kind-visibility rows", () => {
    const toggle = (input: string, kind: string) =>
      parseCommandText(input, realistic).find((c) => c.id === `hide-kind:${kind}`);

    it("a verb plus the whole kind name is exact, singular or plural", () => {
      expect(toggle("hide human", "human")?.resolution).toBe("exact");
      expect(toggle("hide humans", "human")?.resolution).toBe("exact");
      expect(toggle("hide tv series", "tv series")?.resolution).toBe("exact");
    });

    it("a partial word is still offered, but fuzzy", () => {
      expect(toggle("Hide Us", "musical group")?.resolution).toBe("fuzzy");
      expect(toggle("Man", "human")?.resolution).toBe("fuzzy");
      expect(toggle("hide series", "tv series")?.resolution).toBe("fuzzy");
    });

    it("a bare kind word with no verb is fuzzy: it names the kind, it doesn't ask to hide it", () => {
      expect(toggle("human", "human")?.resolution).toBe("fuzzy");
    });
  });

  describe("group references in queries", () => {
    it("parses hide @by-folder/\"src\" into an inGroup query", () => {
      const groupCtx: QueryTextContext = {
        ...context,
        namedQueries: [
          {
            id: "line-1",
            handle: "by-folder",
            resultId: "named:line-1",
          },
        ],
        groups: [
          {
            groupingQueryId: "line-1",
            groupId: "src",
            name: "src",
            memberIds: ["n1"],
            structural: true,
          },
        ],
      };
      const candidate = parseCommandText('hide @by-folder/"src"', groupCtx).find((c) => !c.disabled);
      expect(candidate).toBeDefined();
      expect(candidate?.program.statements[0]).toMatchObject({
        commands: [
          {
            family: "traversal",
            kind: "applyEffect",
            action: "hide",
            source: { kind: "inGroup", grouping: "line-1", group: "src" },
          },
        ],
      });
    });
  });
});
