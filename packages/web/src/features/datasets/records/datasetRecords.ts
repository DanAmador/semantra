import type { FieldRole } from "@semantra/core";
import { useMemo, useState } from "react";

import {
  nodeFields,
  NO_FIELDS,
  type DatasetRecords,
  type KnownField,
  type KnownFields,
  type RecordEnd,
  type RecordLink,
  type RecordNode,
} from "./recordsModel";

import type { GraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store";
import { useGraphEvents, type NodeAttributesUpdatedPayload } from "@/entities/brain/store/useGraphEvents";
import type { ImportedDataset } from "@/entities/query/lib/importedConnector/datasetGraph";
import { useImportedDatasetStore } from "@/entities/query/lib/importedConnector/datasetStore";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import { graphFactsFor, type GraphFacts } from "@/features/graph-facts/graphFacts";
import { getDisplayLabel } from "@/features/scene/panels/modules/NodeDetails/nodeIdDisplay";
import { isLiveConnector } from "@/features/shell/model/datasetLiveness";
import { useCoalescedCallback } from "@/shared/lib/useCoalescedCallback";

/**
 * Where a Dataset's nodes and links are read from, for its tables (#202). An imported Dataset is
 * read from its own record: everything its files gave, whether or not the Scene shows it. Any
 * other is read off the Scene: a live Dataset has only what was fetched so far. Read only.
 */

/** An imported Dataset's own nodes and links, in the order its files gave them. */
export const importedRecords = (dataset: Pick<ImportedDataset, "index" | "mapping" | "blueprint">): DatasetRecords => {
  const known = recordsOfIndex.get(dataset.index);
  if (known) return known;
  const records = readImported(dataset);
  recordsOfIndex.set(dataset.index, records);
  return records;
};

/**
 * One read per Dataset as it is now: a Dataset read again is a new record with a new index, and
 * every table of the same one (the pane's picker and its table) shares this.
 */
const recordsOfIndex = new WeakMap<ImportedDataset["index"], DatasetRecords>();

/**
 * The most nodes, and the most links, an imported Dataset's tables read (#268). A bigger Dataset (a
 * Lean proof map) shows its first rows of each, said as read "so far"; paging through the rest is
 * for later. Below it, every row is read, as before.
 */
export const RECORDS_READ_MAX = 100_000;

/**
 * An imported Dataset's nodes and links in file order, read from its compact index (#268): each
 * made for this read only, so a table never leaves the whole Dataset made behind it. Up to
 * {@link RECORDS_READ_MAX} of each; past that, the first rows, `soFar`.
 */
const readImported = (dataset: Pick<ImportedDataset, "index" | "mapping" | "blueprint">): DatasetRecords => {
  const { compact } = dataset.index;
  const nodes: RecordNode[] = [];
  for (let at = 0; at < Math.min(compact.nodeCount, RECORDS_READ_MAX); at += 1) {
    const node = compact.peek(at);
    const id = compact.sceneId(at);
    nodes.push({ id, name: String(node.label ?? id), kind: node.type ?? "", fields: nodeFields(node.properties) });
  }
  const end = (id: string): RecordEnd => {
    const at = compact.indexOf(id);
    return { id, name: at < 0 ? id : compact.label(at) };
  };
  const links: RecordLink[] = [];
  for (const link of compact.peekLinks(RECORDS_READ_MAX)) {
    links.push({
      id: String(link.id),
      relation: link.type ?? "",
      from: end(String(link.source)),
      to: end(String(link.target)),
      fields: link.properties ?? NO_FIELDS,
    });
  }
  const cut = compact.nodeCount > RECORDS_READ_MAX || compact.graph.linkCount > RECORDS_READ_MAX;
  return { nodes, links, soFar: cut, known: knownFields(dataset) };
};

/**
 * A field's position in a kind's table by its role in the Blueprint, in the order the Mapping panel
 * lists roles (`ROLE_ORDER`): what groups the nodes, their place, what measures them, paths,
 * descriptions, what points at another node, ids, and last the fields with no role.
 */
const ROLE_RANK: Record<FieldRole, number> = {
  label: 0,
  category: 1,
  position: 2,
  number: 3,
  path: 4,
  text: 5,
  reference: 6,
  id: 7,
  other: 8,
};

/**
 * An imported Dataset's own fields, from its Blueprint: each kind's are its columns, whatever they
 * are called, and nothing the app wrote beside them is. They are ordered by role, so the first
 * handful a table opens with says something about its nodes. The fields a node or a link is read
 * by go last: its name is the first column already (the field only differs where names are cut),
 * its id is for machines, and its kind or relation says the same on every row. The place the read
 * wrote from the file's own fields (`x`, `y`, `z`, or `center`) is one field, `position`.
 */
const knownFields = (dataset: Pick<ImportedDataset, "mapping" | "blueprint">): KnownFields => {
  const { mapping, blueprint } = dataset;
  const named = (fields: readonly (string | null | undefined)[]) =>
    fields.filter((field): field is string => typeof field === "string");
  const readBy = new Set(named([mapping.label, mapping.id, mapping.kind]));
  const kinds: Record<string, KnownField[]> = {};
  for (const kind of blueprint.kinds) {
    // A stable sort: fields of one role keep the Blueprint's order, by name.
    const ranked = [...kind.fields]
      .sort((a, b) => ROLE_RANK[a.role] - ROLE_RANK[b.role])
      .map((field): KnownField => (field.name === "position" && field.role === "position" ? { name: field.name, place: true } : { name: field.name }));
    kinds[kind.name] = [...ranked.filter((field) => !readBy.has(field.name)), ...ranked.filter((field) => readBy.has(field.name))];
  }
  return { kinds, linksLast: named([mapping.edgeId, mapping.edgeKind]) };
};

/**
 * Everything the graph store's per-source index files under a Dataset. Its buckets are keyed per
 * Query (`${sourceId}:${queryId}`), the way the drawer counts a Dataset (`sceneCountsBySource`).
 */
const idsOfSource = (index: ReadonlyMap<string, ReadonlySet<string>>, sourceId: string): Set<string> => {
  const ids = new Set<string>();
  for (const [key, bucket] of index) {
    if (key !== sourceId && !key.startsWith(`${sourceId}:`)) continue;
    for (const id of bucket) ids.add(id);
  }
  return ids;
};

/**
 * What the Scene holds of a Dataset: its nodes and links in the graph now, hidden ones included.
 * A link's ends are named from the graph, so an end in another Dataset still has its name.
 */
export const sceneRecords = (input: {
  graph: GraphologyBrain["graph"];
  sourceId: string;
  sourceIndex: ReadonlyMap<string, ReadonlySet<string>>;
  edgeSourceIndex: ReadonlyMap<string, ReadonlySet<string>>;
  soFar: boolean;
}): DatasetRecords => {
  const { graph, sourceId } = input;
  const nodes: RecordNode[] = [];
  for (const id of idsOfSource(input.sourceIndex, sourceId)) {
    const attributes = graph.getNodeAttributes(id);
    if (!attributes) continue;
    nodes.push({
      id,
      name: getDisplayLabel(attributes as unknown as Record<string, unknown>, id),
      kind: attributes.type ?? "",
      fields: nodeFields(attributes.properties),
    });
  }
  const end = (id: string): RecordEnd => ({
    id,
    name: getDisplayLabel((graph.getNodeAttributes(id) ?? {}) as unknown as Record<string, unknown>, id),
  });
  const links: RecordLink[] = [];
  for (const key of idsOfSource(input.edgeSourceIndex, sourceId)) {
    const attributes = graph.getEdgeAttributes(key);
    if (!attributes) continue;
    const [source, target] = graph.extremities(key);
    links.push({
      id: key,
      relation: attributes.type ?? "",
      from: end(String(source)),
      to: end(String(target)),
      fields: attributes.properties ?? NO_FIELDS,
    });
  }
  return { nodes, links, soFar: input.soFar };
};

/** The attributes of a node a row reads. */
const ROW_ATTRIBUTES: readonly string[] = ["label", "type", "properties"];

/**
 * Whether an attribute update changed something a row shows. The payload's `attributes` is the
 * node's full set, so what changed is read from `name` (set, remove) or `data` (merge).
 */
const changesWhatARowShows = (payload: NodeAttributesUpdatedPayload): boolean => {
  if (payload.type === "set" || payload.type === "remove") return ROW_ATTRIBUTES.includes(String(payload.name));
  if (payload.type === "merge") return ROW_ATTRIBUTES.some((name) => name in payload.data);
  return true;
};

const NO_RECORDS: DatasetRecords = Object.freeze({ nodes: [], links: [], soFar: false });

/** The records with Graph facts made from each read of a Dataset, for the facts they were made with. */
const withFactsOf = new WeakMap<DatasetRecords, { facts: GraphFacts; records: DatasetRecords }>();

/**
 * A Dataset's records with each node's Graph facts (#216), the Scene's (`graphFactsFor`, worked out
 * now if nothing read them yet), so a node the Scene does not hold has none. They sit beside the
 * node's fields, never among them, and each that some row of a kind has is a column of its own
 * after the kind's fields. Read only: the records themselves are not written to.
 */
export const withGraphFacts = (records: DatasetRecords, facts: GraphFacts): DatasetRecords => {
  const known = withFactsOf.get(records);
  if (known?.facts === facts) return known.records;
  let any = false;
  const nodes = records.nodes.map((node) => {
    const values = facts.of(node.id);
    if (!values) return node;
    any = true;
    return { ...node, facts: values };
  });
  const withFacts: DatasetRecords = any ? { ...records, nodes, facts: facts.facts.map((fact) => fact.name) } : records;
  withFactsOf.set(records, { facts, records: withFacts });
  return withFacts;
};

/**
 * A Dataset's nodes and links, live: an imported Dataset's own record while its files are loaded
 * in this session, else what the Scene holds of it, read again when the Scene's graph changes
 * (one read per frame, however many rows an ingest brings). Each node carries its Graph facts
 * beside its fields (#216, `withGraphFacts`), so an imported Dataset is read again then too.
 * `enabled: false` reads and watches nothing, for a table handed its records by whoever mounts it.
 */
export const useDatasetRecords = (sourceId: string, { enabled = true }: { enabled?: boolean } = {}): DatasetRecords => {
  const dataset = useImportedDatasetStore((state) => state.datasets.get(sourceId));
  const live = useSceneDataSourceStore((state) => isLiveConnector(state.attachedSources.get(sourceId)?.connectorId));
  const brain = useGraphStore((state) => state.brain);
  const sourceIndex = useGraphStore((state) => state.sourceIndex);
  const edgeSourceIndex = useGraphStore((state) => state.edgeSourceIndex);
  const [revision, setRevision] = useState(0);
  const bump = useCoalescedCallback(() => setRevision((current) => current + 1));
  const watchScene = enabled && dataset === undefined;
  useGraphEvents(
    watchScene
      ? {
          structuralChange: bump,
          // A node's name or fields can change with no new node (a label that arrives after its
          // node). What the Scene paints on a node every frame is not a field: it is not read again.
          nodeAttributesUpdated: (payload) => {
            if (changesWhatARowShows(payload)) bump();
          },
        }
      : // An imported Dataset's own record stays, but its Graph facts follow the Scene's graph.
        enabled
        ? { structuralChange: bump }
        : {},
  );

  return useMemo(
    () =>
      !enabled
        ? NO_RECORDS
        : withGraphFacts(
            dataset
              ? importedRecords(dataset)
              : sceneRecords({ graph: brain.graph, sourceId, sourceIndex, edgeSourceIndex, soFar: live }),
            graphFactsFor(brain),
          ),
    // `revision` stands for the graph's contents: `brain.graph` is one object that changes in place.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [enabled, dataset, brain, sourceId, sourceIndex, edgeSourceIndex, live, revision],
  );
};
