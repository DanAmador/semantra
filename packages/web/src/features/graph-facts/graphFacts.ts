import { ROLE_FACT } from "./role";

import type { GraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import type { GraphFactKind, GroupingFactEntry } from "@/entities/query/model/grouping";


/**
 * Graph facts (#216; CONTEXT.md "Graph fact"): fields Semantra works out for each node from the
 * Scene's graph rather than reading them from a file, such as a node's number of links. This is
 * the one seam they are worked out in: {@link graphFactsFor} holds the Scene's, per topology
 * version, and works each one out only when something reads it: a Grouping keyed on it, the
 * Inspector or a Dataset's records table. Listing them (the key menu) works nothing out.
 *
 * A Graph fact is its own thing, never a field: it has its own name ("number of links") and its own
 * Grouping key, so a file's field of any name neither hides it nor is covered by it.
 *
 * A Graph fact is never kept: nothing here writes to the brain, a query or a saved Workspace. A
 * Grouping keyed on one carries only its name, and the values are worked out again on load and
 * whenever the graph changes. Every Dataset gets the built-in ones ({@link LINKS_FACT}, `ROLE_FACT`); a
 * Connector's pack declares its own (`PrivateConnectorPack.graphFacts`, {@link registerGraphFact}).
 * React-free.
 */

/** A Graph fact's value on one node: a number, yes or no, or one of its named values. */
export type GraphFactValue = number | boolean | string;

/** The Scene's graph as a Graph fact reads it: every node (hidden ones too) and every link. */
export interface GraphFactsGraph {
  nodes: readonly {
    id: string;
    label?: string | null;
    /** The node's kind. */
    type?: string | null;
    /** Its own fields. */
    properties?: Readonly<Record<string, unknown>> | null;
    /** The Dataset it came from. */
    sourceId?: string | null;
  }[];
  links: readonly {
    source: string;
    target: string;
    /** The link's relation. */
    type?: string | null;
  }[];
}

/** One Graph fact: a value every node may have, and how it is worked out. */
export interface GraphFact {
  /**
   * What it is called, in plain words, everywhere: the Grouping grammar (`group by number of
   * links in 4 bands`), the key menu, the Inspector and the records table. A
   * Grouping line keeps it, so it never changes. Letters, digits, single spaces and hyphens only.
   */
  name: string;
  /** A number groups in Bands; yes or no in two Groups; a category in one Group per value. */
  kind: GraphFactKind;
  /** A category's values, in the order their Groups list (the first highest). */
  categories?: readonly string[];
  /** What it is, in a few plain words: the key menu's hint and the Inspector's. */
  hint: string;
  /**
   * Each node's value, worked out from the whole Scene's graph; a node with no value is left out.
   * A Connector's fact gives values only to its own Datasets' nodes (by `sourceId`), so nothing is
   * said about another Dataset's. A fact that throws is left out for that graph. Every fact of one
   * graph reads the same graph object, so facts that come from one piece of work (an analysis with
   * several per-node figures) can share it by caching on that object.
   */
  workOut: (graph: GraphFactsGraph) => ReadonlyMap<string, GraphFactValue>;
  /** Why a node has its value, in one sentence the Inspector shows in place of the value. */
  reasonOf?: (graph: GraphFactsGraph, nodeId: string) => string | undefined;
}

/** The built-in fact's name. */
const NUMBER_OF_LINKS = "number of links";

/**
 * A node's number of links, every Dataset's first Graph fact: each link the node is at either end
 * of, once, whatever its relation (two links between the same nodes are two), a link to itself once
 * too, so it equals the Inspector's count of the node's links. A node with none has 0.
 */
export const LINKS_FACT: GraphFact = {
  name: NUMBER_OF_LINKS,
  kind: "number",
  hint: "how many links each node has",
  workOut: (graph) => {
    const counts = new Map<string, number>();
    for (const node of graph.nodes) counts.set(node.id, 0);
    for (const link of graph.links) {
      const source = counts.get(link.source);
      if (source !== undefined) counts.set(link.source, source + 1);
      if (link.target === link.source) continue;
      const target = counts.get(link.target);
      if (target !== undefined) counts.set(link.target, target + 1);
    }
    return counts;
  },
};

/** The facts every Dataset gets, in their order. */
const BUILT_IN: readonly GraphFact[] = [LINKS_FACT, ROLE_FACT];

/** The facts Connectors' packs declared, in the order they were registered. */
const registered: GraphFact[] = [];
/** Bumps on every change of {@link registered}, so a cache knows the facts it read are stale. */
let revision = 0;

/** Which registration the facts are at: a cache over them compares it. */
export const graphFactsRevision = (): number => revision;

/** A name the grammar reads as one key, unquoted: words of letters, digits and hyphens, one space apart. */
const PLAIN_WORDS = /^[\p{L}\p{N}][\p{L}\p{N}-]*(?: [\p{L}\p{N}][\p{L}\p{N}-]*)*$/u;

/**
 * Declare a Connector's Graph fact (its pack does, through `registerPrivateConnectorPack`): every
 * node may get it beside the built-in ones. One of the same name is replaced, so a pack that loads
 * twice declares it once; a built-in name cannot be taken, and a name must be plain words. Returns
 * how to take it back, which takes it only while it is this fact.
 */
export const registerGraphFact = (fact: GraphFact): (() => void) => {
  if (BUILT_IN.some((known) => known.name === fact.name)) {
    throw new Error(`The Graph fact "${fact.name}" is built in: a Connector cannot declare it again.`);
  }
  if (!PLAIN_WORDS.test(fact.name)) {
    throw new Error(`The Graph fact "${fact.name}" needs a name of plain words: letters, digits and hyphens, one space apart.`);
  }
  const at = registered.findIndex((known) => known.name === fact.name);
  if (at === -1) registered.push(fact);
  else registered[at] = fact;
  revision += 1;
  return () => {
    const index = registered.indexOf(fact);
    if (index === -1) return;
    registered.splice(index, 1);
    revision += 1;
  };
};

/** Every Graph fact there is here: the built-in ones, then each Connector's. */
export const graphFactDefinitions = (): readonly GraphFact[] => [...BUILT_IN, ...registered];

/** The Graph facts of one graph, each worked out on its first read. */
export interface GraphFacts {
  /** Every fact there is, in order. Listing them works nothing out. */
  facts: readonly GraphFact[];
  /** One fact's value on each node that has one; empty for a fact that is none of these, or threw. */
  valuesOf: (name: string) => ReadonlyMap<string, GraphFactValue>;
  /** A node's facts by name, in the facts' order (works every fact out); undefined for a node with none. */
  of: (nodeId: string) => Readonly<Record<string, GraphFactValue>> | undefined;
  /** Why a node has a fact's value, for a fact that says; undefined otherwise. */
  reasonOf: (name: string, nodeId: string) => string | undefined;
}

const isValueOf = ({ kind, categories }: GraphFact, value: unknown): value is GraphFactValue =>
  kind === "number"
    ? typeof value === "number" && Number.isFinite(value)
    : kind === "category"
      ? typeof value === "string" && (categories ?? []).includes(value)
      : typeof value === "boolean";

const NO_VALUES: ReadonlyMap<string, GraphFactValue> = new Map();

/**
 * A graph's Graph facts, each worked out on its first read and kept. `graph` may be a function: it
 * is called once, on the first read, so a reader that only lists the facts reads no graph. A value
 * of the wrong kind is dropped; a fact that throws is left out (in development, a warning names it).
 */
export const workOutGraphFacts = (
  graph: GraphFactsGraph | (() => GraphFactsGraph),
  facts: readonly GraphFact[] = graphFactDefinitions(),
): GraphFacts => {
  let read: GraphFactsGraph | undefined = typeof graph === "function" ? undefined : graph;
  const graphOf = (): GraphFactsGraph => (read ??= (graph as () => GraphFactsGraph)());
  const values = new Map<string, ReadonlyMap<string, GraphFactValue>>();
  const valuesOf = (name: string): ReadonlyMap<string, GraphFactValue> => {
    const known = values.get(name);
    if (known) return known;
    const fact = facts.find((candidate) => candidate.name === name);
    let worked: ReadonlyMap<string, GraphFactValue> = NO_VALUES;
    if (fact) {
      try {
        const kept = new Map<string, GraphFactValue>();
        for (const [id, value] of fact.workOut(graphOf())) if (isValueOf(fact, value)) kept.set(id, value);
        worked = kept;
      } catch (error) {
        if (import.meta.env.DEV) {
          console.warn(`The Graph fact "${name}" could not be worked out on this graph, so it is left out.`, error);
        }
      }
    }
    values.set(name, worked);
    return worked;
  };
  let byNode: Map<string, Record<string, GraphFactValue>> | undefined;
  const of = (nodeId: string) => {
    if (!byNode) {
      byNode = new Map();
      for (const fact of facts) {
        for (const [id, value] of valuesOf(fact.name)) {
          const row = byNode.get(id);
          if (row) row[fact.name] = value;
          else byNode.set(id, { [fact.name]: value });
        }
      }
    }
    return byNode.get(nodeId);
  };
  const reasonOf = (name: string, nodeId: string) => {
    const fact = facts.find((candidate) => candidate.name === name);
    return fact?.reasonOf && valuesOf(name).has(nodeId) ? fact.reasonOf(graphOf(), nodeId) : undefined;
  };
  return { facts, valuesOf, of, reasonOf };
};

/** A Graph fact's value in words: yes or no, its name, or the number, to at most six decimals. */
export const graphFactText = (value: GraphFactValue): string =>
  typeof value === "boolean" ? (value ? "yes" : "no") : typeof value === "string" ? value : String(Number(value.toFixed(6)));

/** A Graph fact as the key vocabulary offers it. */
export const graphFactEntry = (fact: GraphFact): GroupingFactEntry => ({
  fact: fact.name,
  kind: fact.kind,
  hint: fact.hint,
  ...(fact.categories ? { categories: fact.categories } : {}),
});

/** The brain's graph as plain data, the way a Graph fact reads it. */
const graphOfBrain = (brain: GraphologyBrain): GraphFactsGraph => {
  const nodes: GraphFactsGraph["nodes"][number][] = [];
  brain.graph.forEachNode((id, attrs) => {
    nodes.push({
      id,
      label: attrs.label ?? null,
      type: attrs.type ?? null,
      properties: attrs.properties ?? null,
      // The Dataset is on the properties; the node's own `sourceId` names the query result.
      sourceId: (attrs.properties?.sourceId as string | undefined) ?? attrs.sourceId ?? null,
    });
  });
  const links: GraphFactsGraph["links"][number][] = [];
  brain.graph.forEachEdge((_key, attrs, source, target) => {
    links.push({ source, target, type: attrs.type ?? null });
  });
  return { nodes, links };
};

interface Held {
  version: number;
  revision: number;
  /** The graph this version's facts read, once one is read or handed in. */
  graph?: GraphFactsGraph;
  facts: GraphFacts;
}

const cache = new WeakMap<GraphologyBrain, Held>();

/**
 * The Scene's Graph facts, for the brain's graph as it is: the same object until the graph changes
 * (its topology version: a node or link come or gone, a field changed; never a paint) or a
 * Connector's facts are registered. Each fact is worked out on its first read. `graph` is a copy of
 * the brain's graph a caller already made for this version (the Grouping's input): the first to
 * ask hands it in, so the facts read it rather than the brain again.
 */
export const graphFactsFor = (brain: GraphologyBrain, graph?: GraphFactsGraph): GraphFacts => {
  let held = cache.get(brain);
  if (!held || held.version !== brain.topologyVersion || held.revision !== revision) {
    const fresh: Held = { version: brain.topologyVersion, revision, facts: undefined as unknown as GraphFacts };
    fresh.facts = workOutGraphFacts(() => (fresh.graph ??= graphOfBrain(brain)));
    cache.set(brain, fresh);
    held = fresh;
  }
  if (graph && !held.graph) held.graph = graph;
  return held.facts;
};
