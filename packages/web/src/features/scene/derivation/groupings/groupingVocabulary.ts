import {
  directoryLevels,
  KIND_FIELD,
  scalarValue,
  type GroupingGraphInput,
  type GroupingNodeInput,
} from "./groupingGraphInput";

import {
  GROUPING_ALGORITHMS,
  type GroupingFieldEntry,
  type GroupingKeyVocabulary,
  type GroupingRelationEntry,
} from "@/entities/query/model/grouping";
import { GRAPHIFY_HIERARCHY_CONFIG } from "@/features/scene/graph/simulation/lib/hierarchy/deriveHierarchy";

/**
 * The keys a Grouping can use on this graph (#123 § Key vocabulary). This is the ONE function
 * the Blueprint (#118) replaces: until it exists, the vocabulary is read off the data.
 *
 * - category fields: node properties (and the node's kind) with at least 2 values and at most
 *   40% as many values as there are nodes; a field that only names another one
 *   (`community_name` for `community`), repeats the kind, or holds the path is left out;
 * - relations: every link relation, the known containment ones first;
 * - `folder`: when nodes carry a file path;
 * - the algorithm list;
 * - the Graph facts the input carries (#216): a number in Bands, yes or no in two.
 *
 * Nodes of an imported Dataset follow what its Mapping says instead (#144): their fields are
 * offered when the Mapping panel groups by them (`DatasetVocabulary.groupFields`), and their
 * relations are containment when its Blueprint says so, so a correction changes the options.
 */

/** What an imported Dataset's Mapping and Blueprint say its nodes and links are. */
export interface DatasetVocabulary {
  /** The fields the Mapping groups by, on any of its kinds. */
  groupFields: ReadonlySet<string>;
  /** Each relation, as the Scene names it, and whether it means containment. */
  containment: ReadonlyMap<string, boolean>;
}

/** The imported Dataset a source id names, or undefined for live data. */
export type DatasetVocabularyOf = (sourceId: string) => DatasetVocabulary | undefined;

/** A category has at most this share of the node count as distinct values. */
const MAX_CATEGORY_SHARE = 0.4;

/** Path field names, the Graphify one first. */
const PATH_FIELDS = [
  GRAPHIFY_HIERARCHY_CONFIG.pathField,
  "path",
  "file_path",
  "filepath",
  "file",
  "source_path",
].filter((field): field is string => typeof field === "string");

const CONTAINMENT_RELATIONS = GRAPHIFY_HIERARCHY_CONFIG.containmentRelations ?? [];

/**
 * The node field holding a file path, or null when no node carries one. Of several, the one most
 * nodes carry, so a property a few notes add (`source_file`) never takes the folders from the rest.
 */
export const detectPathField = (nodes: readonly GroupingNodeInput[]): string | null => {
  let best: string | null = null;
  let most = 0;
  for (const field of PATH_FIELDS) {
    const carriers = nodes.filter((node) => directoryLevels(node, field) !== null).length;
    if (carriers > most) [best, most] = [field, carriers];
  }
  return best;
};

interface FieldStats {
  values: Set<string>;
  covered: number;
  /** Every value equals the node's kind (Graphify's `file_type` repeats `type`). */
  mirrorsKind: boolean;
  /** An imported Dataset's Mapping groups by it: offered with 2 values or more, whatever the share. */
  grouped: boolean;
}

const byName = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export const groupingKeyVocabulary = (
  input: GroupingGraphInput,
  datasetOf: DatasetVocabularyOf = () => undefined
): GroupingKeyVocabulary => {
  const nodeCount = input.nodes.length;
  const maxDistinct = Math.floor(nodeCount * MAX_CATEGORY_SHARE);
  const pathField = detectPathField(input.nodes);

  const told = new Map<string, DatasetVocabulary | undefined>();
  const toldFor = (sourceId: string | null | undefined): DatasetVocabulary | undefined => {
    if (!sourceId) return undefined;
    if (!told.has(sourceId)) told.set(sourceId, datasetOf(sourceId));
    return told.get(sourceId);
  };

  const stats = new Map<string, FieldStats>();
  const record = (field: string, value: string, kind: string | null, grouped = false) => {
    let entry = stats.get(field);
    if (!entry) {
      entry = { values: new Set(), covered: 0, mirrorsKind: true, grouped: false };
      stats.set(field, entry);
    }
    entry.covered += 1;
    if (grouped) entry.grouped = true;
    // Past the cap the field is out anyway, unless a Mapping groups by it; stop growing the set.
    if (entry.grouped || entry.values.size <= maxDistinct) entry.values.add(value);
    if (field !== KIND_FIELD && value !== kind) entry.mirrorsKind = false;
  };

  const folders = new Set<string>();
  const sourceOf = new Map<string, DatasetVocabulary | undefined>();
  for (const node of input.nodes) {
    const kind = scalarValue(node.type);
    const dataset = toldFor(node.sourceId);
    sourceOf.set(node.id, dataset);
    if (kind !== null) record(KIND_FIELD, kind, kind);
    for (const [field, raw] of Object.entries(node.properties ?? {})) {
      if (field === KIND_FIELD || field === pathField) continue;
      // An imported Dataset's field is offered only when its Mapping groups by it.
      if (dataset && !dataset.groupFields.has(field)) continue;
      const value = scalarValue(raw);
      if (value !== null) record(field, value, kind, dataset !== undefined);
    }
    if (pathField) for (const dir of directoryLevels(node, pathField) ?? []) folders.add(dir);
  }

  const isCategory = (entry: FieldStats) =>
    entry.values.size >= 2 && (entry.grouped || entry.values.size <= maxDistinct);
  const namesAnother = (field: string) =>
    !stats.get(field)?.grouped && field.endsWith("_name") && stats.has(field.slice(0, -"_name".length));
  const hasName = (field: string) => stats.has(`${field}_name`);

  const fields: GroupingFieldEntry[] = [...stats.entries()]
    .filter(([field, entry]) => {
      if (!isCategory(entry) || namesAnother(field)) return false;
      return field === KIND_FIELD || !(entry.mirrorsKind && stats.has(KIND_FIELD));
    })
    .map(([field, entry]) => ({ field, distinct: entry.values.size, covered: entry.covered }))
    .sort(
      (a, b) =>
        Number(hasName(b.field)) - Number(hasName(a.field)) ||
        b.covered - a.covered ||
        byName(a.field, b.field)
    );

  const relationCounts = new Map<string, number>();
  // What an imported Dataset's Blueprint says a relation means: containment wins over not.
  const toldContainment = new Map<string, boolean>();
  for (const link of input.links) {
    const relation = scalarValue(link.type);
    if (relation === null) continue;
    relationCounts.set(relation, (relationCounts.get(relation) ?? 0) + 1);
    const said = sourceOf.get(link.source)?.containment.get(relation);
    if (said !== undefined) toldContainment.set(relation, said || toldContainment.get(relation) === true);
  }
  const isContainment = (relation: string) =>
    toldContainment.get(relation) ?? CONTAINMENT_RELATIONS.includes(relation);
  const containmentRank = (relation: string) => {
    const index = CONTAINMENT_RELATIONS.indexOf(relation);
    return index < 0 || !isContainment(relation) ? Number.POSITIVE_INFINITY : index;
  };
  const relations: GroupingRelationEntry[] = [...relationCounts.entries()]
    .map(([relation, count]) => ({
      relation,
      count,
      containment: isContainment(relation),
    }))
    .sort(
      (a, b) =>
        Number(b.containment) - Number(a.containment) ||
        containmentRank(a.relation) - containmentRank(b.relation) ||
        b.count - a.count ||
        byName(a.relation, b.relation)
    );

  return {
    fields,
    relations,
    folder: pathField ? { pathField, folderCount: folders.size } : null,
    algorithms: GROUPING_ALGORITHMS,
    // Graph facts (#216) are offered as what they are, a number or yes or no, never as a category
    // field: they are not among the properties read above.
    ...(input.facts && input.facts.length > 0 ? { facts: input.facts } : {}),
  };
};

/**
 * The Scene's default category (#119): the category field the vocabulary offers first (for an
 * imported Dataset, one its Mapping and so its Blueprint groups by, or its kind), else `kind`,
 * each node's own kind. The Cluster preset sorts by it when no Grouping arranges.
 */
export const defaultCategoryField = (vocabulary: GroupingKeyVocabulary): string =>
  vocabulary.fields[0]?.field ?? KIND_FIELD;
