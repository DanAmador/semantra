import { inferBlueprint, type Blueprint, type BlueprintLink, type BlueprintNode } from "@semantra/core";

import type { GraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { isPid, isQid } from "@/entities/query/lib/wikidataConnector/ids";

/**
 * The Blueprint of what the Scene holds of a Dataset that keeps none of its own (a live one, such
 * as Wikidata): its nodes by kind (`type`) and the links between them by relation, inferred as an
 * import infers one (`inferBlueprint`), without fields. It grows with each fetch and a removed node
 * drops out of the counts, because it is read from the Dataset's nodes in the Scene now.
 *
 * Where the data carries Wikidata's own ids, a kind gets its class id (`Q5` for human, from the
 * nodes' `instanceOfIds`) and a relation its property id (`P50`, from the links'
 * `wikidataPropertyId`): the one each kind or relation carries most often.
 */

const NO_FIELDS: Readonly<Record<string, unknown>> = {};

type Properties = Readonly<Record<string, unknown>> | undefined;

const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];

/** A node's class id for its kind: the id beside the label its kind is named by, else its only id. */
const classIdOf = (kind: string, properties: Properties): string | undefined => {
  const ids = strings(properties?.instanceOfIds);
  if (ids.length === 0) return undefined;
  const labels = strings(properties?.instanceOf);
  const at = labels.indexOf(kind);
  if (at >= 0 && labels.length === ids.length) return ids[at];
  return ids.length === 1 ? ids[0] : undefined;
};

/** Votes only for a bare Wikidata id (`valid` says which shape): the payload's fallbacks can carry `P` or a URL. */
const vote = (
  tallies: Map<string, Map<string, number>>,
  name: string,
  id: string | undefined,
  valid: (id: string) => boolean,
) => {
  if (!id || !valid(id)) return;
  let tally = tallies.get(name);
  if (!tally) {
    tally = new Map();
    tallies.set(name, tally);
  }
  tally.set(id, (tally.get(id) ?? 0) + 1);
};

const winner = (tally: Map<string, number> | undefined): string | undefined => {
  let best: string | undefined;
  let bestCount = 0;
  for (const [id, count] of tally ?? []) {
    if (count > bestCount || (count === bestCount && best !== undefined && id < best)) {
      best = id;
      bestCount = count;
    }
  }
  return best;
};

/**
 * The Dataset's node ids in the Scene. The graph store's index keys a source's nodes per query
 * (`${sourceId}:${queryId}`), as the Datasets drawer counts them.
 */
const sceneNodesOf = (
  graph: GraphologyBrain["graph"],
  sourceIndex: ReadonlyMap<string, ReadonlySet<string>>,
  sourceId: string,
): Set<string> => {
  const ids = new Set<string>();
  for (const [key, bucket] of sourceIndex) {
    if (key !== sourceId && !key.startsWith(`${sourceId}:`)) continue;
    for (const id of bucket) if (graph.hasNode(id)) ids.add(id);
  }
  return ids;
};

/** The Blueprint of what the Scene holds of `sourceId`; undefined when it holds none of it. */
export const inferSceneBlueprint = (
  brain: GraphologyBrain,
  sourceIndex: ReadonlyMap<string, ReadonlySet<string>>,
  sourceId: string,
): Blueprint | undefined => {
  const { graph } = brain;
  const inDataset = sceneNodesOf(graph, sourceIndex, sourceId);
  if (inDataset.size === 0) return undefined;

  const kindIds = new Map<string, Map<string, number>>();
  const nodes: BlueprintNode[] = [];
  for (const id of inDataset) {
    const attributes = graph.getNodeAttributes(id);
    const kind = attributes?.type ?? "";
    nodes.push({ id, kind, fields: NO_FIELDS });
    vote(kindIds, kind, classIdOf(kind, attributes?.properties as Properties), isQid);
  }

  const relationIds = new Map<string, Map<string, number>>();
  const links: BlueprintLink[] = [];
  for (const source of inDataset) {
    for (const key of graph.outEdges(source)) {
      const target = graph.target(key);
      if (!inDataset.has(target)) continue;
      const attributes = graph.getEdgeAttributes(key);
      const relation = attributes?.type ?? "";
      links.push({ source, target, relation });
      const propertyId = (attributes?.properties as Properties)?.wikidataPropertyId;
      vote(relationIds, relation, typeof propertyId === "string" ? propertyId : undefined, isPid);
    }
  }

  const blueprint = inferBlueprint({ nodes, links });
  return {
    ...blueprint,
    kinds: blueprint.kinds.map((kind) => {
      const wikidataId = winner(kindIds.get(kind.name));
      return wikidataId ? { ...kind, wikidataId } : kind;
    }),
    relations: blueprint.relations.map((relation) => {
      const wikidataId = winner(relationIds.get(relation.name));
      return wikidataId ? { ...relation, wikidataId } : relation;
    }),
  };
};

/**
 * One Blueprint per Dataset per version of the Scene's index. The graph store replaces the index
 * once per landed fetch and once per removal, never per frame or hover, so a Blueprint is worked out
 * at most once per change, and only when something reads it.
 */
const cache = new WeakMap<ReadonlyMap<string, ReadonlySet<string>>, Map<string, Blueprint | undefined>>();

export const sceneBlueprintOf = (
  brain: GraphologyBrain,
  sourceIndex: ReadonlyMap<string, ReadonlySet<string>>,
  sourceId: string,
): Blueprint | undefined => {
  let byDataset = cache.get(sourceIndex);
  if (!byDataset) {
    byDataset = new Map();
    cache.set(sourceIndex, byDataset);
  }
  if (!byDataset.has(sourceId)) byDataset.set(sourceId, inferSceneBlueprint(brain, sourceIndex, sourceId));
  return byDataset.get(sourceId);
};
