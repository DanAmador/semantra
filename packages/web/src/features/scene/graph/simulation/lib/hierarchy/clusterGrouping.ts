import type { Vector3Like } from "three";

import { arrangeLayoutFor, currentArrangeLayout, type ArrangeLayout } from "./arrangeLayout";
import { packGroupDiscTargets } from "./groupAnchors";

import type { GraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store";
import { groupingFlagHolders } from "@/entities/query/command/groupingCommands";
import { groupingSpecKey, type GroupingAlgorithm } from "@/entities/query/model/grouping";
import type { NamedQuery } from "@/entities/query/model/namedQuery";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { getActiveGroupings, groupingVocabularyFor } from "@/features/scene/derivation/groupings/activeGroupings";
import type { ForcePipelineContribution } from "@/features/scene/graph/simulation/domain/forceEngine/contributions";
import type { ForceSpec } from "@/features/scene/graph/simulation/domain/forceEngine/types";
import { DEFAULT_GROUP_COHESION } from "@/shared/store/simulationConfigStore";
import type { ForceMode } from "@/shared/types/simulation";

/**
 * The Cluster preset lays out by the Groups the territories draw (#116), so each territory stays
 * one compact region:
 * - **which Grouping:** the line holding Arrange, else the line holding Outline (so Cluster packs
 *   what the map shows even with Arrange switched off), else none, and Cluster sorts by the
 *   Scene's default category as before (`clusterKeysFor`, #119). Force keeps to Arrange alone:
 *   plain Force is a layout of its own, Cluster always sorts by something;
 * - **where:** every innermost Group (a territory region) is a circle sized by its members,
 *   inner Groups packed inside their top-level Group's circle, all packed around the origin with
 *   gaps between them (`packGroupDiscTargets`); each member is pulled to its own spot inside its
 *   Group's circle, so Groups fill their discs and never overlap;
 * - **how hard:** the group cohesion knob (`groupCohesion01`) scales the pull, and links between
 *   Groups pull with a small share of the link force (`groupLinkHolding`, `linkWeights.ts`).
 */

/** The Grouping the Cluster preset lays out by: Arrange, else Outline; null when neither is held. */
export const currentClusterGrouping = (
  brain: GraphologyBrain = useGraphStore.getState().brain,
  queries: readonly NamedQuery[] = useNamedQueryStore.getState().queries,
): ArrangeLayout | null => {
  const arranging = currentArrangeLayout(brain, queries);
  if (arranging) return arranging;
  if (!groupingFlagHolders(queries).outline) return null;
  const outline = getActiveGroupings(brain, queries).outline;
  if (!outline || outline.groups.length === 0) return null;
  return arrangeLayoutFor(outline, groupingVocabularyFor(brain).folder?.pathField ?? null);
};

/**
 * Which line the Cluster preset lays out by, and by what, as a string ("" when none): the
 * simulation re-applies its forces when this changes. A projection over the query set.
 */
export const selectClusterLineKey = (queries: readonly NamedQuery[]): string => {
  const holders = groupingFlagHolders(queries);
  const line = holders.arrange ?? holders.outline;
  return line ? `${line.id}\u0000${groupingSpecKey(line.producer)}` : "";
};

/**
 * Whether a Grouping algorithm's result that just landed from the grouping Worker (#126) changes
 * what the layout follows in this mode: Tree, Force and Real places lay out by the Arrange line,
 * Cluster by the Arrange line or else the Outline one. The simulation re-applies its forces then,
 * as it does when a Real places layout lands.
 */
export const algorithmResultMovesLayout = (
  layoutMode: ForceMode,
  algorithm: GroupingAlgorithm,
  queries: readonly NamedQuery[] = useNamedQueryStore.getState().queries,
): boolean => {
  const holders = groupingFlagHolders(queries);
  const line =
    layoutMode === "cluster"
      ? (holders.arrange ?? holders.outline)
      : layoutMode === "tree" || layoutMode === "force" || layoutMode === "placed"
        ? holders.arrange
        : undefined;
  return line?.producer.keys.some((key) => key.kind === "algorithm" && key.algorithm === algorithm) ?? false;
};

/**
 * The Groups the layout follows in this mode, as a key ("" for none): the Arrange line's layout
 * for Tree, Force and Real places, the Arrange or else Outline line's for Cluster. For an
 * algorithm key it names the result the Groups came from (`ArrangeLayout.key`), so it changes when
 * that line's result lands (#126), and not when a result lands for another line or scope. The
 * simulation compares it with the one it last applied before waking the layout.
 */
export const followedLayoutKey = (
  layoutMode: ForceMode,
  brain: GraphologyBrain = useGraphStore.getState().brain,
  queries: readonly NamedQuery[] = useNamedQueryStore.getState().queries,
): string => {
  if (layoutMode === "cluster") return currentClusterGrouping(brain, queries)?.key ?? "";
  if (layoutMode === "tree" || layoutMode === "force" || layoutMode === "placed") {
    return currentArrangeLayout(brain, queries)?.key ?? "";
  }
  return "";
};

interface TargetsSlot {
  brain: object;
  key: string;
  targets: Map<string, Vector3Like>;
  version: number;
}

let targetsSlot: TargetsSlot | null = null;
let targetsVersion = 0;

/**
 * Cluster's targets for a Grouping: its Groups packed and filled (`packGroupDiscTargets`),
 * `spacing` world units per unit (the link rest length). Read from the whole brain, hidden nodes
 * too, so a hide or a show never repacks the Groups; the nodes in no Group are packed as one
 * more Group. Rebuilt only when the Grouping, the brain's topology or the spacing changes;
 * `version` changes with every rebuild, for the worker's signature.
 */
export const groupedClusterTargets = (
  grouping: ArrangeLayout,
  brain: GraphologyBrain,
  spacing: number,
): { targets: Map<string, Vector3Like>; version: number } => {
  const key = `${grouping.key}\u0001${brain.topologyVersion}\u0001${spacing}`;
  if (targetsSlot?.brain !== brain || targetsSlot.key !== key) {
    const ungrouped: string[] = [];
    brain.graph.forEachNode((id) => {
      if (!grouping.membership.has(id)) ungrouped.push(String(id));
    });
    targetsVersion += 1;
    targetsSlot = {
      brain,
      key,
      targets: packGroupDiscTargets(grouping.membership, spacing, ungrouped, grouping.topOrder),
      version: targetsVersion,
    };
  }
  return { targets: targetsSlot.targets, version: targetsSlot.version };
};

/**
 * The cohesion knob (0 to 1) as a multiplier on a Grouping's pull: 1 at the default, so the
 * presets pull as they always have; 0.2 at the loosest (never nothing, so Groups still read as
 * Groups) and 1.8 at the tightest.
 */
export const cohesionScale = (cohesion01: number): number => {
  const cohesion = Number.isFinite(cohesion01) ? Math.min(1, Math.max(0, cohesion01)) : DEFAULT_GROUP_COHESION;
  return 0.2 + 1.6 * cohesion;
};

/**
 * With a Grouping, Cluster pulls z at this share of x and y, as Force's arrange does
 * (`FORCE_ARRANGE_Z_STRENGTH`): the Groups spread on a plane, where territories read, without the
 * graph being flattened.
 */
export const CLUSTER_GROUPED_Z_SHARE = 0.15;

const strengthOf = (specs: readonly ForceSpec[], id: string): number | null => {
  const strength = (specs.find((spec) => spec.id === id)?.params as { strength?: unknown } | undefined)?.strength;
  return typeof strength === "number" && Number.isFinite(strength) ? strength : null;
};

/**
 * The Cluster preset's pull toward its targets, scaled by the cohesion knob: an overlay over the
 * preset's own x/y/z specs (so the dev force editor still sets the base). With a Grouping, z pulls
 * at `CLUSTER_GROUPED_Z_SHARE` of x. Null when nothing changes (the default, with no Grouping).
 */
export const clusterCohesionContribution = ({
  specs,
  scale,
  grouped,
  dimensionality,
}: {
  specs: readonly ForceSpec[];
  scale: number;
  grouped: boolean;
  dimensionality: 2 | 3;
}): ForcePipelineContribution | null => {
  if (scale === 1 && !grouped) return null;
  const patchOf = (id: string, strength: number | null) => {
    const spec = specs.find((candidate) => candidate.id === id);
    if (!spec || strength === null) return [];
    return [{ id, params: { ...(spec.params as Record<string, unknown>), strength } as ForceSpec["params"] }];
  };
  const x = strengthOf(specs, "x");
  const y = strengthOf(specs, "y");
  const z = grouped ? (x === null ? null : x * CLUSTER_GROUPED_Z_SHARE) : strengthOf(specs, "z");
  return {
    patches: [
      ...patchOf("x", x === null ? null : x * scale),
      ...patchOf("y", y === null ? null : y * scale),
      // In 2D the plane constraint owns depth and the preset keeps z off.
      ...(dimensionality === 3 ? patchOf("z", z === null ? null : z * scale) : []),
    ],
  };
};
