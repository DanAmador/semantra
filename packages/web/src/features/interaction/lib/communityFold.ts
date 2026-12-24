import type { GraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { liveGroupingLine } from "@/entities/query/command/groupingCommands";
import { runQueryCommand } from "@/entities/query/command/runQueryCommand";
import { foldAtLayer } from "@/entities/query/model/grouping";
import type { NamedQuery } from "@/entities/query/model/namedQuery";
import { isCommunitiesAlone } from "@/features/scene/derivation/fold/foldHierarchy";
import { foldHierarchyOf } from "@/features/scene/derivation/fold/foldSync";

/**
 * Collapse and Expand on the Scene while it is grouped by Communities (ticket
 * semantra/supernodes/050, the Scene menu's half; design on 040 and 041): one press folds the
 * Scene one rung up Louvain's levels, one press back opens it one rung down. The state is the live
 * Grouping line's `fold`, so each press is one undo step and the line, a Workspace and a share
 * link carry it. The node menu's ladder (leaves, then its Group, then the parent) is ticket 050's
 * other half and builds on this.
 */

export interface CommunityFold {
  /** The live Grouping line the fold is written on. */
  lineId: string;
  /** How far the Scene is folded now: 0 is every node, `rungs` is the top level. */
  layer: number;
  /** How many levels there are to fold through; at least 1. */
  rungs: number;
  /**
   * How many Groups the fold holds opened or shut on their own, present only when it holds any. Such
   * a fold is one more step past either end of the layers (ticket semantra/supernodes/046).
   */
  own?: { open: number; shut: number };
}

/**
 * The fold the Scene menu acts on, or null when the live Grouping is not Communities alone, is
 * switched off, or has no levels yet (its result has not landed): Collapse and Expand then keep
 * their old meaning, the branch clean up.
 */
export const communityFoldOf = (brain: GraphologyBrain, queries: readonly NamedQuery[]): CommunityFold | null => {
  const line = liveGroupingLine(queries);
  if (!line || !isCommunitiesAlone(line.producer.keys)) return null;
  return layerFoldOf(brain, queries);
};

/**
 * The same fold for any live Grouping that has levels (Communities, a Folder tree, a `then` list):
 * what the keys and the Group menu's stepper act on (ticket semantra/supernodes/046). Null when
 * there is no live Grouping, it is switched off, or it has no levels yet.
 */
export const layerFoldOf = (brain: GraphologyBrain, queries: readonly NamedQuery[]): CommunityFold | null => {
  const line = liveGroupingLine(queries);
  if (!line || line.enabled === false) return null;
  const { keys, scope, fold } = line.producer;
  const { hierarchy } = foldHierarchyOf(brain, { keys, ...(scope ? { scope } : {}) }, queries);
  if (hierarchy.rungs === 0) return null;
  const layer = Math.min(Math.max(0, Math.floor(fold?.layer ?? 0)), hierarchy.rungs);
  const open = fold?.open?.length ?? 0;
  const shut = fold?.shut?.length ?? 0;
  return { lineId: line.id, layer, rungs: hierarchy.rungs, ...(open + shut > 0 ? { own: { open, shut } } : {}) };
};

const foldTo = (fold: CommunityFold, layer: number): Promise<unknown> =>
  runQueryCommand({ family: "grouping", kind: "setFold", id: fold.lineId, fold: foldAtLayer(null, layer, fold.rungs) });

/** Whether there is a level above the Scene's to fold to, or a Group opened on its own to fold back. */
export const canCollapseCommunities = (fold: CommunityFold): boolean => fold.layer < fold.rungs || fold.own !== undefined;
/** Whether there is a level below the Scene's to open to, or a Group shut on its own to open. */
export const canExpandCommunities = (fold: CommunityFold): boolean => fold.layer > 0 || fold.own !== undefined;

/** One rung up (at the top with a Group opened on its own: the top layer alone). Does nothing otherwise at the top. */
export const collapseCommunities = (fold: CommunityFold): Promise<unknown> =>
  canCollapseCommunities(fold) ? foldTo(fold, fold.layer + 1) : Promise.resolve();

/** One rung down (at the bottom with a Group shut on its own: no fold). Does nothing otherwise at the bottom. */
export const expandCommunities = (fold: CommunityFold): Promise<unknown> =>
  canExpandCommunities(fold) ? foldTo(fold, fold.layer - 1) : Promise.resolve();

/** Every Group into its top hub, or (`false`) every Group open, in one step: the Scene menu's Collapse all in a host's pane. */
export const foldEvery = (fold: CommunityFold, collapsed: boolean): Promise<unknown> => foldTo(fold, collapsed ? fold.rungs : 0);
