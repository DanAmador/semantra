import type { CompactGraph } from "../../index/compactGraph";
import type { ImportanceRule } from "../../index/rankNodes";
import type { ReadyMapping } from "../readyMappings";

/**
 * The Lean Connector's Ready mapping, for the proof map `tools/lean-proofmap` writes (NDJSON: one
 * record per line, `t` says which). Unlike the others it is not read as JSON: the compact index
 * reads the lines a slice at a time (`createProofMapBuilder`), so the mapping below names what that
 * reading makes (the kinds, the relations, which relations contain) and the file's own shape is
 * the `t` key of its lines. What the Connector adds to the Dataset lives here too: the Wikidata id
 * and docs page of a declaration, and how a path between two declarations goes by default.
 */

/** The relation that puts a node inside another: a declaration in its module, a module in its folder, a topic in its parent. */
export const LEAN_CONTAINS = "in";
/** A declaration's topic (`link` lines, rel `topic`): the declaration hangs under it, so the topic tree opens onto theorems. */
export const LEAN_TOPIC = "topic";
/** A link from a declaration to one its statement names (its proof may use it too). */
export const LEAN_IS_ABOUT = "is about";
/** A link from a declaration to one only its proof uses. */
export const LEAN_PROVES_WITH = "proves with";
/**
 * The two links of a use, from the user to the used: the same words the Map of math uses. Whether
 * the declaration was named outright (`ex` in the export) is a flag on the link, not part of its
 * name ({@link CompactGraph.explicit}; on a Dataset's link, its `explicit` property).
 */
export const LEAN_USE_RELATIONS: readonly string[] = [LEAN_IS_ABOUT, LEAN_PROVES_WITH];
/** A Lean use link's property: true where the declaration is named outright, false where only elaboration put it there. */
export const LEAN_EXPLICIT_PROPERTY = "explicit";

/**
 * The six links of the bundled Map of math (`tools/lean-proofmap/scripts/map_of_math.py`), direct
 * uses only but the last. `part of` is the one that nests: an area in its parent area, a famous item in its
 * area, read child to parent (the parent at the target, found from its tree shape as for any
 * drop). The other five are dependencies, and the reading below says so, so none is ever taken
 * for nesting: `builds on` (area to area, statements that mention the other area), `proves with`
 * (area to area, uses found only in proofs), `is about` (a famous theorem whose statement names a
 * famous concept), `uses` (a famous item that uses another directly, when `is about` does not
 * already say it) and `rests on` (a famous theorem whose proof reaches another within eight uses). The full-Mathlib reader says `is about` and `proves with` too, declaration to
 * declaration ({@link LEAN_USE_RELATIONS}), beside its own `in`, `topic` and `imports`.
 */
export const MAP_OF_MATH_PART_OF = "part of";
export const MAP_OF_MATH_RESTS_ON = "rests on";
export const MAP_OF_MATH_DEPENDENCIES = ["builds on", LEAN_PROVES_WITH, LEAN_IS_ABOUT, "uses", MAP_OF_MATH_RESTS_ON] as const;

/** The node property a famous declaration's Wikidata id is kept in. */
export const LEAN_WIKIDATA_PROPERTY = "wikidata";
/**
 * The node property a declaration's Mathlib docs page address is kept in: one name in the bundled
 * Map of math (its famous nodes) and in all of Mathlib (its declarations).
 */
export const LEAN_DOCS_PROPERTY = "docsUrl";
/**
 * The node properties a famous node lists its Lean statements in: three plain lists in one order
 * (names, Lean kinds, docs pages), since the import keeps lists of plain values and drops lists of objects.
 */
export const LEAN_STATEMENTS_PROPERTY = "statements";
export const LEAN_STATEMENT_KINDS_PROPERTY = "statementKinds";
export const LEAN_STATEMENT_DOCS_PROPERTY = "statementDocs";
/**
 * Properties the node's own actions read (Open on Wikidata, Open Mathlib docs) and its Lean
 * statements list shows: the property list never shows them as raw values.
 */
export const LEAN_HIDDEN_PROPERTIES: readonly string[] = [
  LEAN_WIKIDATA_PROPERTY,
  LEAN_DOCS_PROPERTY,
  LEAN_STATEMENTS_PROPERTY,
  LEAN_STATEMENT_KINDS_PROPERTY,
  LEAN_STATEMENT_DOCS_PROPERTY,
];

/** One Lean statement of a famous node, with its Mathlib docs page. */
export interface LeanStatement {
  decl: string;
  leanKind: string;
  docsUrl: string;
}

const textList = (value: unknown): string[] => (Array.isArray(value) ? value.map((item) => (typeof item === "string" ? item : "")) : []);

/** The Lean statements a famous node lists, in order; one without a name or a docs page is left out. */
export const leanStatementsOf = (properties: Record<string, unknown> | undefined): LeanStatement[] => {
  const names = textList(properties?.[LEAN_STATEMENTS_PROPERTY]);
  const kinds = textList(properties?.[LEAN_STATEMENT_KINDS_PROPERTY]);
  const docs = textList(properties?.[LEAN_STATEMENT_DOCS_PROPERTY]);
  const statements: LeanStatement[] = [];
  names.forEach((decl, index) => {
    const docsUrl = docs[index];
    if (decl && docsUrl) statements.push({ decl, leanKind: kinds[index] ?? "", docsUrl });
  });
  return statements;
};

/** A node's Wikidata page, or null when it has no id (`Q` and digits only). */
export const leanWikidataUrl = (properties: Record<string, unknown> | undefined): string | null => {
  const id = properties?.[LEAN_WIKIDATA_PROPERTY];
  return typeof id === "string" && /^Q\d+$/.test(id) ? `https://www.wikidata.org/wiki/${id}` : null;
};

export const LEAN_DEFAULT_DOCS_ROOT = "https://leanprover-community.github.io/mathlib4_docs/";

/** A declaration's page in the Mathlib docs: its module's page, at its name. */
export const leanDocsUrl = (module: string, name: string, docsRoot: string = LEAN_DEFAULT_DOCS_ROOT): string =>
  `${docsRoot.endsWith("/") ? docsRoot : `${docsRoot}/`}${module.split(".").join("/")}.html#${name}`;

/**
 * How a path between two declarations goes in a Lean Dataset: along proof uses in one direction
 * (from a declaration to what it uses, never up through modules or topics), and never through the
 * most-used declarations (`Eq`, `Nat`, `id`: they connect everything to everything and say nothing).
 */
export const LEAN_PATH_DEFAULTS = {
  direction: "forward",
  /** Relations a path never follows: containment, imports and topics are not proof uses. */
  avoidRelations: ["in", "imports", "topic"],
  /** How many of the most-used declarations a path never goes through (it can still start or end at one). */
  skipMostUsed: 100,
} as const;

/** How many links of a kind each node has coming in, counting only proof uses. */
const usesInDegrees = (graph: CompactGraph): Uint32Array => {
  const isUses = graph.linkKinds.map((kind) => LEAN_USE_RELATIONS.includes(kind));
  const counts = new Uint32Array(graph.nodeCount);
  const { in: incoming } = graph;
  for (let node = 0; node < graph.nodeCount; node += 1) {
    let uses = 0;
    for (let slot = incoming.offsets[node]; slot < incoming.offsets[node + 1]; slot += 1) {
      if (isUses[incoming.kinds[slot]]) uses += 1;
    }
    counts[node] = uses;
  }
  return counts;
};

/**
 * The node numbers of the `count` declarations most used by others (most `is about` and `proves with` links in), most
 * used first; ties go to the earlier node. Declarations never used are never among them.
 */
export const mostUsedDeclarations = (graph: CompactGraph, count: number = LEAN_PATH_DEFAULTS.skipMostUsed): number[] => {
  const counts = usesInDegrees(graph);
  const top: number[] = [];
  const before = (a: number, b: number) => counts[a] > counts[b] || (counts[a] === counts[b] && a < b);
  for (let node = 0; node < graph.nodeCount; node += 1) {
    if (counts[node] === 0) continue;
    if (top.length === count && !before(node, top[top.length - 1])) continue;
    let at = top.length;
    while (at > 0 && before(node, top[at - 1])) at -= 1;
    top.splice(at, 0, node);
    if (top.length > count) top.pop();
  }
  return top;
};

/**
 * "Most important" in math: how much rests on a result, not how often a line of Lean names it (raw
 * use puts `Set.ext` and `mul_one` on top). The Map of math holds the number; all of Mathlib is
 * counted here, for the declarations with a Wikidata id, which are the ones people know by name.
 */
const LEAN_IMPORTANCE: ImportanceRule = {
  stored: [
    {
      property: "dependents",
      each: "results rest on it",
      measure: "how many results in Mathlib rest on it, directly or through others",
    },
    { property: "theorems", each: "theorems in it", measure: "how many of Mathlib's theorems are in it" },
  ],
  known: {
    property: LEAN_WIKIDATA_PROPERTY,
    relations: LEAN_USE_RELATIONS,
    maxSteps: 8,
    skipMostUsed: LEAN_PATH_DEFAULTS.skipMostUsed,
    each: "results rest on it",
    measure: "how many results in this file rest on it, directly or through others",
  },
  chainRelations: [MAP_OF_MATH_RESTS_ON, "uses", "builds on", LEAN_PROVES_WITH, LEAN_IS_ABOUT],
};

export const LEAN_READY_MAPPING: ReadyMapping = {
  id: "lean",
  name: "Lean",
  importance: LEAN_IMPORTANCE,
  // An area of the Map of math is drawn by its theorems, its sub-areas' included (#276): "Analysis"
  // itself holds none. All of Mathlib (a proof map) has no such nodes and sizes by links.
  nodeSize: { property: "theorems", over: MAP_OF_MATH_PART_OF },
  // Proof maps (.ndjson) are indexed directly (`isProofMapFileName`); this shape matches the
  // bundled Map of math JSON (`tools/lean-proofmap/scripts/map_of_math.py`) so both the Lean
  // entry's sample button and a plain drop or reload restore read it with Lean.
  shape: [{ keys: ["nodes", "links"], fields: { nodes: ["type", "theorems"], links: ["relation", "weight"] } }],
  mapping: {
    version: 2,
    fileCount: 1,
    kinds: [],
    relations: [],
    containment: [LEAN_CONTAINS, LEAN_TOPIC],
    fields: {
      format: "node-link",
      id: "id",
      kind: "type",
      label: "label",
      assembly: null,
      position: null,
      cluster: null,
      clusterName: null,
      edgeKind: "relation",
      edgeId: null,
      confidence: null,
      sourceLocation: null,
    },
    readings: {
      kinds: [
        {
          kind: "Area",
          roles: {
            id: "hide",
            type: "hide",
            label: "name",
            theorems: "measure",
            declarations: "measure",
          },
        },
        // A Concept reads the same as a Theorem: both are famous items, only the kind differs.
        ...(["Theorem", "Concept"] as const).map((kind) => ({
          kind,
          roles: { id: "hide" as const, type: "hide" as const, label: "name" as const, dependents: "measure" as const },
        })),
      ],
      relations: MAP_OF_MATH_DEPENDENCIES.map((relation) => ({ relation, meaning: "dependency" as const })),
      linkDirection: "meaningful",
      hiddenLinkFields: ["relation"],
    },
  },
  summary: {
    kinds: [{ name: "Area" }, { name: "Theorem" }, { name: "Concept" }],
    relations: [
      {
        name: MAP_OF_MATH_PART_OF,
        character: "containment",
        parentEnd: "target",
        pairs: [
          { from: "Theorem", to: "Area" },
          { from: "Concept", to: "Area" },
          { from: "Area", to: "Area" },
        ],
      },
      { name: "builds on", character: "dependency", pairs: [{ from: "Area", to: "Area" }] },
      { name: LEAN_PROVES_WITH, character: "dependency", pairs: [{ from: "Area", to: "Area" }] },
      { name: LEAN_IS_ABOUT, character: "dependency", pairs: [{ from: "Theorem", to: "Concept" }] },
      {
        name: "uses",
        character: "dependency",
        pairs: [
          { from: "Concept", to: "Concept" },
          { from: "Theorem", to: "Concept" },
          { from: "Theorem", to: "Theorem" },
        ],
      },
      { name: MAP_OF_MATH_RESTS_ON, character: "dependency", pairs: [{ from: "Theorem", to: "Theorem" }] },
    ],
  },
};
