import type { Vector3Like } from "three";

import type { HierarchyConfig } from "./deriveHierarchy";
import { packGroupAnchors } from "./groupAnchors";

import type { GraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store";
import {
  groupingFlagHolders,
  liveGroupingLine,
  setGroupingFlag,
  setLiveGrouping,
  type GroupingQuery,
} from "@/entities/query/command/groupingCommands";
import { groupingSpecKey, type GroupingSpec } from "@/entities/query/model/grouping";
import { LIVE_GROUPING_ID } from "@/entities/query/model/groupingIds";
import type { NamedQuery } from "@/entities/query/model/namedQuery";
import { activeNoteGroups } from "@/entities/query/model/oneGrouping";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import {
  defaultCategoryFor,
  getActiveGroupings,
  groupingVocabularyFor,
  type GroupingResult,
} from "@/features/scene/derivation/groupings/activeGroupings";
import type { ForcePipelineContribution } from "@/features/scene/graph/simulation/domain/forceEngine/contributions";

/**
 * Tree mode, the Cluster preset and Force arrange by the Arrange Grouping (#105, #124): the
 * Grouping line holding the Arrange switch says what the tree's hierarchy is, which Groups the
 * clusters pack (`clusterGrouping.ts`, #116), and which packed Group anchors Force pulls softly
 * toward. Without one, Tree falls back to the hierarchy the Blueprint suggests
 * (`sceneHierarchyConfig`), Cluster to the Grouping the territories draw and then to the Scene's
 * default category (`clusterKeysFor`, #119), and Force is plain Force, as before.
 */
export interface ArrangeLayout {
  /**
   * The arranging line and what it sorts by: part of the tree's cache key and the worker's
   * signature. For an algorithm key it also names the result the Groups came from, so a result
   * landing from the grouping Worker (#126) rebuilds what keys on it.
   */
  key: string;
  /** How `deriveHierarchy` builds Tree mode's hierarchy from the Grouping's keys. */
  hierarchyConfig: HierarchyConfig;
  /** A node's innermost Group (its part group, not the whole assembly); null for none. */
  innerGroupOf: (nodeId: string) => string | null;
  /** Node id to its Group ids, outermost first; a node in no Group is absent. */
  membership: ReadonlyMap<string, readonly string[]>;
  /**
   * When the first key is an ordered field's steps (`order`, ticket 128): the top-level Groups in
   * step order, which the anchors and Cluster's targets pack in rows, left to right.
   */
  topOrder?: readonly string[];
  /**
   * Force mode's anchors: each node's innermost Group's centre, the Groups packed as circles
   * (inner ones inside their top-level one) `spacing` world units per unit (`groupAnchors.ts`).
   * Cached per spacing.
   */
  anchorsFor: (spacing: number) => Map<string, Vector3Like>;
}

type ArrangeInput = Pick<GroupingResult, "queryId" | "spec" | "groups" | "membership" | "algorithmStamp">;

const cache = new WeakMap<object, { pathField: string | null; layout: ArrangeLayout }>();

/**
 * The layout inputs for one Arrange Grouping result. The keys map as the brief says:
 * - `folder` alone: the path config (`pathField`), so files sit under their folders;
 * - a containment relation alone: containment;
 * - a category, `louvain`, or any nesting with `then`: the Grouping's own Groups as anchors,
 *   nested as the Grouping nests them (a chain of categories).
 */
export const arrangeLayoutFor = (arrange: ArrangeInput, pathField: string | null): ArrangeLayout => {
  const cached = cache.get(arrange);
  if (cached && cached.pathField === pathField) return cached.layout;

  const [first, ...rest] = arrange.spec.keys;
  let hierarchyConfig: HierarchyConfig;
  if (rest.length === 0 && first?.kind === "folder" && pathField) {
    hierarchyConfig = { pathField };
  } else if (rest.length === 0 && first?.kind === "relation") {
    hierarchyConfig = { containmentRelations: [first.relation] };
  } else {
    hierarchyConfig = {
      groupPaths: arrange.membership,
      groupLabels: new Map(arrange.groups.map((group) => [group.id, group.label])),
    };
  }
  let anchors: { spacing: number; anchorOfNode: Map<string, Vector3Like> } | null = null;
  const topOrder =
    first?.kind === "order" ? arrange.groups.filter((group) => group.level === 0).map((group) => group.id) : undefined;
  const layout: ArrangeLayout = {
    key: `${arrange.queryId}\u0000${groupingSpecKey(arrange.spec)}${
      arrange.algorithmStamp === undefined ? "" : `\u0000${arrange.algorithmStamp}`
    }`,
    hierarchyConfig,
    innerGroupOf: (nodeId) => arrange.membership.get(nodeId)?.at(-1) ?? null,
    membership: arrange.membership,
    ...(topOrder ? { topOrder } : {}),
    anchorsFor: (spacing) => {
      if (anchors?.spacing !== spacing) {
        anchors = { spacing, anchorOfNode: packGroupAnchors(arrange.membership, spacing, topOrder).anchorOfNode };
      }
      return anchors.anchorOfNode;
    },
  };
  cache.set(arrange, { pathField, layout });
  return layout;
};

/** The Arrange Grouping's layout inputs right now, or null when no Grouping arranges. */
export const currentArrangeLayout = (
  brain: GraphologyBrain = useGraphStore.getState().brain,
  queries: readonly NamedQuery[] = useNamedQueryStore.getState().queries,
): ArrangeLayout | null => {
  if (!groupingFlagHolders(queries).arrange) return null;
  const arrange = getActiveGroupings(brain, queries).arrange;
  if (!arrange) return null;
  return arrangeLayoutFor(arrange, groupingVocabularyFor(brain).folder?.pathField ?? null);
};

/**
 * Force mode's pull toward the Arrange Grouping's anchors (controller ruling on #124): the
 * cluster-target x/y/z forces, softer than the Cluster preset's 0.25 so links still shape each
 * Group, and much softer on z, so the Groups spread on a plane without flattening the graph
 * (the prototype pulls z at a seventh of x and y).
 */
export const FORCE_ARRANGE_STRENGTH = 0.1;
export const FORCE_ARRANGE_Z_STRENGTH = 0.015;

/**
 * The overlay that switches the pull on over the Force preset's own specs. `scale` is the group
 * cohesion knob's multiplier (`cohesionScale`, #116): 1 at its default, so the pull is as ruled.
 */
export const forceArrangeContribution = (dimensionality: 2 | 3, scale = 1): ForcePipelineContribution => ({
  patches: [
    { id: "x", enabled: true, params: { strength: FORCE_ARRANGE_STRENGTH * scale } },
    { id: "y", enabled: true, params: { strength: FORCE_ARRANGE_STRENGTH * scale } },
    // In 2D the plane constraint owns depth; the Force preset keeps z off there.
    ...(dimensionality === 3
      ? [{ id: "z", enabled: true, params: { strength: FORCE_ARRANGE_Z_STRENGTH * scale } }]
      : []),
  ],
});

/**
 * Which line arranges, and by what, as a string ("" when none): the simulation re-applies its
 * forces when this changes. A projection over the query set, so paints and unrelated query
 * writes never re-run it.
 */
export const selectArrangeLineKey = (queries: readonly NamedQuery[]): string => {
  const arrange = groupingFlagHolders(queries).arrange;
  return arrange ? `${arrange.id}\u0000${groupingSpecKey(arrange.producer)}` : "";
};

/** The field `group by community` reads. */
const COMMUNITY_FIELD = "community";
/** The field the import fills from CAD `part^assembly` names. */
const ASSEMBLY_FIELD = "assembly";

/**
 * What Tree mode arranges by when nothing does (#105 point 4, #124, #119), in the order a
 * Dataset opens grouped (#134): `group by folder` when the data has a path field, else by the
 * first containment relation (from the Blueprint, #144), else by `assembly` from CAD
 * `part^assembly` names, else by `community`, else `group by louvain`. Null for an empty scene.
 */
export const treeArrangeSpecFor = (brain: GraphologyBrain): GroupingSpec | null => {
  if (brain.graph.order === 0) return null;
  const vocabulary = groupingVocabularyFor(brain);
  if (vocabulary.folder) return { keys: [{ kind: "folder" }] };
  const containment = vocabulary.relations.find((entry) => entry.containment);
  if (containment) return { keys: [{ kind: "relation", relation: containment.relation }] };
  if (vocabulary.fields.some((entry) => entry.field === ASSEMBLY_FIELD)) {
    return { keys: [{ kind: "field", field: ASSEMBLY_FIELD }] };
  }
  if (vocabulary.fields.some((entry) => entry.field === COMMUNITY_FIELD)) {
    return { keys: [{ kind: "field", field: COMMUNITY_FIELD }] };
  }
  return { keys: [{ kind: "algorithm", algorithm: "louvain" }] };
};

/**
 * Tree mode's hierarchy with nothing arranging (#119): the path field and the containment
 * relations the scene's Blueprint-aware key vocabulary finds, with `community` grouping what
 * they leave unplaced. No path and no containment: no config, so a plain tree of the links.
 */
export const sceneHierarchyConfig = (brain: GraphologyBrain = useGraphStore.getState().brain): HierarchyConfig => {
  const vocabulary = groupingVocabularyFor(brain);
  const containmentRelations = vocabulary.relations.filter((entry) => entry.containment).map((entry) => entry.relation);
  const pathField = vocabulary.folder?.pathField;
  if (!pathField && containmentRelations.length === 0) return {};
  return {
    ...(pathField ? { pathField } : {}),
    ...(containmentRelations.length > 0 ? { containmentRelations } : {}),
    ...(vocabulary.fields.some((entry) => entry.field === COMMUNITY_FIELD) ? { categoryField: COMMUNITY_FIELD } : {}),
  };
};

/**
 * Tree mode's hierarchy: the Arrange Grouping's keys, else what the Blueprint suggests
 * (`sceneHierarchyConfig`, #119). The one choice both the tree the forces pull toward and the
 * seeds of new nodes read, so a new node starts at the target it is pulled to.
 */
export const treeHierarchyConfigFor = (
  arrange: ArrangeLayout | null,
  brain: GraphologyBrain = useGraphStore.getState().brain,
): HierarchyConfig => (arrange ? arrange.hierarchyConfig : sceneHierarchyConfig(brain));

/** What the Cluster preset sorts nodes into clusters by. */
export interface ClusterKeys {
  /** Names the choice: part of the worker's signature, so a change reaches its x/y/z forces. */
  key: string;
  /** A node's cluster; null for a node in none (they share one cluster). */
  keyOf: (nodeId: string) => string | null;
}

/**
 * What the Cluster preset sorts nodes by when no Grouping lays it out (#119): the Scene's default
 * category (`defaultCategoryFor`: the category field the key vocabulary offers first, else each
 * node's kind). With a Grouping it packs that Grouping's Groups instead (`clusterGrouping.ts`,
 * #116). The one choice both the cluster targets the forces pull toward and the seeds of new
 * nodes read.
 */
export const clusterKeysFor = (brain: GraphologyBrain = useGraphStore.getState().brain): ClusterKeys => {
  const category = defaultCategoryFor(brain);
  return { key: `category:${category.field}`, keyOf: category.keyOf };
};

/**
 * Entering Tree mode with no Arrange Grouping: a live Group by that is on (an outline-only Scene)
 * switches Arrange on and keeps the key the person chose (final review F19); with none, or one that
 * is off, the live Group by is set with the engine's command (it arranges and outlines). One
 * synchronous write, so a single undo takes it back. Returns the line, or null when a Grouping
 * already arranges, the Scene is grouped by meaning or it is empty.
 */
export const ensureTreeArrangeGrouping = (
  brain: GraphologyBrain = useGraphStore.getState().brain,
): GroupingQuery | null => {
  const { queries } = useNamedQueryStore.getState();
  // Grouped by meaning, a new Grouping would take the groups away: the switch was not about that.
  if (groupingFlagHolders().arrange || activeNoteGroups(queries)) return null;
  const live = liveGroupingLine(queries);
  if (live && live.enabled !== false) {
    setGroupingFlag(LIVE_GROUPING_ID, "arrange", true);
    return liveGroupingLine(useNamedQueryStore.getState().queries);
  }
  const spec = treeArrangeSpecFor(brain);
  return spec ? setLiveGrouping(spec) : null;
};
