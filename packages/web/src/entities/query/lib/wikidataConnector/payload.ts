import type { LinkInput, NodeInput } from "@semantra/core";
import wdk from "wikibase-sdk/wikidata.org";

import {
  parseWikidataEntityId,
  parseWikidataPropertyId,
  addClass,
  qidFromRow,
  resolveEntityLabel,
  resolvePathLabels,
  unique,
  wikidataGraphId,
  type WikidataClass,
  type WikidataLabels,
} from "./identity";
import { isQid } from "./ids";
import { asString, wikimediaHeaders, type SparqlRow } from "./sparql";

import type { RawGraphPayload } from "@/entities/brain/model/graphologyBrain";
import { buildProvenancedNode } from "@/entities/query/lib/connectorSceneAdapter";
import type { PathResult } from "@/entities/query/lib/wikidataPathfinder";
import type { MatchPredicate, ResolvedEntity, ResolvedProperty } from "@/entities/query/model/remoteQuery";
import { sendRequest } from "@/shared/api/network";


const createNode = (
  sourceId: string,
  entityId: string,
  label: string | undefined,
  description: string | undefined,
  classes: WikidataClass[],
  runId: string,
  wikipediaTitle?: string
): NodeInput => {
  const instanceLabels = unique(classes.map((c) => c.label));
  return buildProvenancedNode({
    id: wikidataGraphId(sourceId, entityId),
    label: label ?? entityId,
    type: instanceLabels[0] ?? undefined,
    sourceId,
    runId,
    extraProperties: {
      wikidataId: entityId,
      wikidataUrl: `https://www.wikidata.org/wiki/${entityId}`,
      wikipediaTitle,
      description,
      instanceOf: instanceLabels,
      // Wikidata's own ids for the classes (Q5), beside their names; the node's kind is the first label.
      instanceOfIds: unique(classes.map((c) => c.id)),
    },
  });
};

/**
 * Shared neighbour-row → payload emitter. `resolveCenter` maps each row to the
 * QID of the node whose expansion produced it: a fixed `entityId` for a single
 * one-hop expand ({@link buildPayload}), or the row's own `?item` for a
 * multi-hop BFS ({@link buildMultiHopPayload}) where rows from many centers are
 * accumulated. The center ("item") node is never re-emitted — it already lives
 * in the scene (seed) or was emitted as a neighbour of a prior hop with its
 * resolved label; re-emitting it with a QID fallback would clobber that label on
 * merge. Neighbour rows always carry a resolved `neighborLabel`, so emitting
 * them (even a back-edge to the root) is safe.
 */
const buildPayloadFromRows = (
  rows: SparqlRow[],
  resolveCenter: (row: SparqlRow) => string | null,
  runId: string,
  sourceId: string
): RawGraphPayload => {
  const nodes = new Map<string, NodeInput>();
  const links = new Map<string, LinkInput>();
  const neighborInstances = new Map<string, WikidataClass[]>();

  for (const row of rows) {
    const neighborQid = qidFromRow(row, "neighbor");
    const classId = qidFromRow(row, "neighborInstance");
    if (neighborQid && classId) {
      neighborInstances.set(
        neighborQid,
        addClass(neighborInstances.get(neighborQid) ?? [], {
          id: classId,
          label: asString(row.neighborInstanceLabel),
        })
      );
    }
  }

  for (const row of rows) {
    const centerQid = resolveCenter(row);
    const neighborQid = qidFromRow(row, "neighbor");
    if (!centerQid || !neighborQid) continue;

    nodes.set(
      neighborQid,
      createNode(
        sourceId,
        neighborQid,
        asString(row.neighborLabel),
        undefined,
        neighborInstances.get(neighborQid) ?? [],
        runId
      )
    );

    const propId = parseWikidataEntityId(row.prop) ?? asString(row.prop) ?? "P";
    const direction = asString(row.direction) === "in" ? "in" : "out";
    const itemGraphId = wikidataGraphId(sourceId, centerQid);
    const neighborGraphId = wikidataGraphId(sourceId, neighborQid);
    const source = direction === "in" ? neighborGraphId : itemGraphId;
    const target = direction === "in" ? itemGraphId : neighborGraphId;
    const id = `${sourceId}:${source}:${propId}:${target}`;
    links.set(id, {
      id,
      source,
      target,
      type: asString(row.propLabel) ?? propId,
      tags: [sourceId],
      properties: {
        sourceId,
        // The bare id (P50); `propId` above stays as it was so link ids do not change.
        wikidataPropertyId: parseWikidataPropertyId(row.prop) ?? propId,
        wikidataPropertyLabel: asString(row.propLabel),
        provenanceRunIds: [runId],
      },
    });
  }

  return { nodes: Array.from(nodes.values()), links: Array.from(links.values()) };
};

export const buildPayload = (
  rows: SparqlRow[],
  entityId: string,
  runId: string,
  sourceId: string
): RawGraphPayload => buildPayloadFromRows(rows, () => entityId, runId, sourceId);

/**
 * `find <type> where …` results.
 *
 * `typeLabel` is the type the query MATCHED ON, and it is stamped on every node
 * rather than fetched: the compiled SPARQL constrains `?item wdt:P31 wd:<type>`,
 * so every row is an instance of it by construction. Passing `[]` here (as this
 * did) left every match result `type: undefined` — which is why a `find human
 * where birthplace:Berlin` landed 80 identically gray nodes while seed/expand,
 * which resolve their own `instanceOf` labels, came back coloured. The type is
 * free; it was already in the operation.
 */
export const buildMatchPayload = (
  rows: SparqlRow[],
  runId: string,
  sourceId: string,
  typeLabel?: string,
  predicates: ReadonlyArray<MatchPredicate> = [],
  typeId?: string
): RawGraphPayload => {
  const nodes = new Map<string, NodeInput>();
  const links = new Map<string, LinkInput>();
  const instanceLabels: WikidataClass[] = typeLabel || typeId ? [{ id: typeId, label: typeLabel }] : [];

  // Value anchors only (owner ruling): each entity filter value becomes a node,
  // and every matched item links to it via the property — a connected star,
  // not a floating set. The type is a stamped attribute, never a hub node.
  const anchors = predicates.filter(
    (p): p is Extract<MatchPredicate, { kind: "entity" }> => p.kind === "entity"
  );
  for (const anchor of anchors) {
    nodes.set(anchor.value.id, createNode(sourceId, anchor.value.id, anchor.value.label, undefined, [], runId));
  }

  for (const row of rows) {
    const entityId = qidFromRow(row, "item");
    if (!entityId) continue;
    nodes.set(entityId, createNode(sourceId, entityId, asString(row.itemLabel), undefined, instanceLabels, runId));

    const itemGraphId = wikidataGraphId(sourceId, entityId);
    for (const anchor of anchors) {
      const target = wikidataGraphId(sourceId, anchor.value.id);
      const id = `${sourceId}:${itemGraphId}:${anchor.property.id}:${target}`;
      links.set(id, {
        id,
        source: itemGraphId,
        target,
        type: anchor.property.label,
        tags: [sourceId],
        properties: {
          sourceId,
          wikidataPropertyId: anchor.property.id,
          wikidataPropertyLabel: anchor.property.label,
          provenanceRunIds: [runId],
        },
      });
    }
  }

  return { nodes: Array.from(nodes.values()), links: Array.from(links.values()) };
};

/**
 * The triple-form `expand` operation: fetch every entity connected to `anchor`
 * through `property` in `direction`, and link each one to the anchor — a
 * connected star around the anchor, mirroring `buildMatchPayload`'s value-anchor
 * shape (which links matched items to a filter value, not the type). A row
 * whose id equals the anchor's own id is never self-linked.
 *
 * T7fix: unlike `match`, an arbitrary `anchor --property-->` triple doesn't
 * constrain a single type by construction, so — like `buildPayloadFromRows`'s
 * `neighborInstanceLabel` handling — each result's own `wdt:P31` is resolved
 * per row via `compileWikidataExpand`'s OPTIONAL projection rather than
 * stamped. Every node this builder emits (anchor included) is typed from that
 * resolved `itemInstanceLabel` accumulation instead of the old hard-coded `[]`,
 * which left every expand result permanently `type: undefined`.
 */
export const buildExpandPayload = (
  rows: SparqlRow[],
  runId: string,
  sourceId: string,
  anchor: ResolvedEntity,
  property: ResolvedProperty,
  direction: "in" | "out"
): RawGraphPayload => {
  const nodes = new Map<string, NodeInput>();
  const links = new Map<string, LinkInput>();
  // Multi-valued P31 fans a single item out into several rows (same shape
  // `buildPayloadFromRows` handles for `neighborInstanceLabel`) — accumulate per
  // entity before emitting nodes. Scanned over every row (unfiltered) so a row
  // whose id equals the anchor's own id — never linked, see below — still
  // contributes to the anchor's own type if WDQS happens to return one.
  const itemInstances = new Map<string, WikidataClass[]>();
  for (const row of rows) {
    const rowEntityId = qidFromRow(row, "item");
    const classId = qidFromRow(row, "itemInstance");
    if (rowEntityId && classId) {
      itemInstances.set(
        rowEntityId,
        addClass(itemInstances.get(rowEntityId) ?? [], { id: classId, label: asString(row.itemInstanceLabel) })
      );
    }
  }
  nodes.set(
    anchor.id,
    createNode(sourceId, anchor.id, anchor.label, undefined, itemInstances.get(anchor.id) ?? [], runId)
  );
  const anchorGraphId = wikidataGraphId(sourceId, anchor.id);
  for (const row of rows) {
    const entityId = qidFromRow(row, "item");
    if (!entityId || entityId === anchor.id) continue; // never self-link the anchor
    nodes.set(
      entityId,
      createNode(sourceId, entityId, asString(row.itemLabel), undefined, itemInstances.get(entityId) ?? [], runId)
    );
    const itemGraphId = wikidataGraphId(sourceId, entityId);
    // `in` = results point at the anchor; `out` = the anchor points at them.
    const [source, target] = direction === "in" ? [itemGraphId, anchorGraphId] : [anchorGraphId, itemGraphId];
    const id = `${sourceId}:${source}:${property.id}:${target}`;
    links.set(id, {
      id, source, target, type: property.label, tags: [sourceId],
      properties: { sourceId, wikidataPropertyId: property.id, wikidataPropertyLabel: property.label, provenanceRunIds: [runId] },
    });
  }
  return { nodes: Array.from(nodes.values()), links: Array.from(links.values()) };
};

/**
 * D1: build one payload from rows accumulated across every hop of a depth-N
 * expand. Each row is attributed to ITS own center via the projected `?item`
 * (all `loadExpandRows` results carry it — the batched query projects it), so a
 * distance-2 neighbour links to the distance-1 node that discovered it, not to
 * the root. Node/link shape is identical to {@link buildPayload}; for a single
 * hop the two produce the same payload (every row's `?item` is the root).
 */
export const buildMultiHopPayload = (
  rows: SparqlRow[],
  runId: string,
  sourceId: string
): RawGraphPayload =>
  buildPayloadFromRows(rows, (row) => qidFromRow(row, "item"), runId, sourceId);

/** Turn a reconstructed BFS path into scene nodes + edges (real triple direction). */
export const buildBfsPathPayload = (
  path: PathResult,
  labels: Map<string, string>,
  instanceClasses: Map<string, WikidataClass[]>,
  sourceId: string,
  runId: string
): RawGraphPayload => {
  const nodes: NodeInput[] = path.nodes.map((qid) =>
    createNode(sourceId, qid, labels.get(qid), undefined, instanceClasses.get(qid) ?? [], runId)
  );
  const links: LinkInput[] = path.edges.map((edge) => {
    const source = wikidataGraphId(sourceId, edge.subj);
    const target = wikidataGraphId(sourceId, edge.obj);
    const propLabel = labels.get(edge.prop);
    return {
      id: `${sourceId}:${source}:${edge.prop}:${target}`,
      source,
      target,
      type: propLabel ?? edge.prop,
      tags: [sourceId],
      properties: {
        sourceId,
        wikidataPropertyId: edge.prop,
        wikidataPropertyLabel: propLabel,
        provenanceRunIds: [runId],
      },
    };
  });
  return { nodes, links };
};

export const buildSeedPayload = async (
  entityId: string,
  runId: string,
  sourceId: string,
  fallback?: { label?: string; description?: string },
  signal?: AbortSignal
): Promise<RawGraphPayload> => {
  if (!wdk.isEntityId(entityId)) throw new Error(`"${entityId}" is not a Wikidata id`);
  const url = wdk.getEntities({
    ids: [entityId],
    languages: ["en", "mul"],
    props: ["labels", "descriptions", "sitelinks", "claims"],
  });
  const headers = wikimediaHeaders("application/json");
  const response = await sendRequest(url, { headers, signal });
  if (!response.ok) {
    throw new Error(`Wikidata entity lookup failed (${response.status})`);
  }
  const data = await response.json() as {
    entities?: Record<string, {
      labels?: WikidataLabels;
      descriptions?: { en?: { value?: string } };
      sitelinks?: { enwiki?: { title?: string } };
      claims?: Record<string, Array<{
        mainsnak?: { datavalue?: { value?: { id?: string } } };
      }>>;
    }>;
  };
  const entity = data.entities?.[entityId];
  if (!entity || ("missing" in entity)) {
    throw new Error(`Wikidata entity ${entityId} not found.`);
  }
  const label =
    resolveEntityLabel(entity.labels, entity.sitelinks?.enwiki?.title) ??
    fallback?.label ??
    entityId;
  const description = entity.descriptions?.en?.value ?? fallback?.description;

  // Resolve P31 (instance-of) from the already-fetched claims — no extra request.
  // The QID labels need one batch wbgetentities call (reusing resolvePathLabels).
  const p31QIds = unique(
    (entity.claims?.P31 ?? [])
      .map((stmt) => stmt.mainsnak?.datavalue?.value?.id)
      .filter((id): id is string => Boolean(id) && isQid(id ?? ""))
  );
  let instanceLabels: WikidataClass[] = p31QIds.map((id) => ({ id }));
  if (p31QIds.length > 0) {
    const labelMap = await resolvePathLabels(p31QIds, signal);
    instanceLabels = p31QIds.map((id) => ({ id, label: labelMap.get(id) }));
  }

  return {
    nodes: [
      createNode(sourceId, entityId, label, description, instanceLabels, runId, entity?.sitelinks?.enwiki?.title),
    ],
    links: [],
  };
};
