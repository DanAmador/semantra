import { commitStructuralProjectionChange } from "./projectionMutationUtils";
import type { GraphProjectionContext, GraphProjectionRef } from "./projectionTypes";

import type { BrainLinkAttributes, GraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import type { FoldLinkPlan, FoldPlan } from "@/features/scene/derivation/fold/foldPlan";
import { foldPlanOf } from "@/features/scene/derivation/fold/foldPlanStore";

/**
 * The fold links in the projection (ticket semantra/supernodes/040). A fold link stands for the
 * source links a folded Group's hidden members had to the rest, one per pair of shown nodes, with
 * a `count`. It is the ONE exception to the projection mirroring the brain (AGENTS.md rule 14,
 * owner-accepted 2026-10-27): the brain never holds one, so no reader of the brain, no event, no
 * topology cache and no saved Workspace ever sees it. The derivation publishes the plan
 * (`foldPlanStore.ts`); this puts its links in the shared raw link list, where the edge renderer
 * reads them and the simulation's list is prepared from them.
 *
 * Re-applied after every projection sync, resync and attribute reconcile, because a hub that
 * leaves the projection takes its fold links with it (a link goes with an end), and one that
 * joins again needs them back. A fold link's id is `foldlink:<lo>|<hi>`, which no brain edge key
 * has.
 */

/** The plan link each projection fold link was made from, so an unchanged plan reuses its objects. */
const madeFrom = new WeakMap<object, FoldLinkPlan>();
/** How many fold links a projection holds, so a Scene with no fold pays nothing to check. */
const heldCount = new WeakMap<object, number>();

const projectionLinkFor = (planned: FoldLinkPlan): BrainLinkAttributes =>
  ({
    id: planned.id,
    source: planned.source,
    target: planned.target,
    type: planned.type,
    active: true,
    fold: true,
    count: planned.count,
    forward: planned.forward,
    reverse: planned.reverse,
    bidirectional: planned.bidirectional,
    weight: planned.weight,
    types: { ...planned.types },
    edgeKeys: [...planned.edgeKeys],
  }) as unknown as BrainLinkAttributes;

const MARKS = ["foldedInto", "foldMemberCount", "foldGroupId", "foldRung"] as const;

/** The plan each projection's nodes carry the fold marks of. */
const marksFrom = new WeakMap<object, FoldPlan>();

/**
 * The fold marks on the projection's own node objects, which the renderer's size writer, the pick
 * radius and the tree layout read (the brain's marks reach them only through a per-node event, and
 * the derivation writes them in bulk). Set from the plan, and cleared on nodes the plan no longer
 * folds, so a hub is drawn and picked at the size of the members it holds.
 */
const syncFoldMarks = (projection: GraphProjectionRef["current"], plan: FoldPlan): boolean => {
  if (marksFrom.get(projection) === plan) return false;
  marksFrom.set(projection, plan);
  let changed = false;
  for (const node of projection.nodes) {
    const id = String(node.id);
    const hub = plan.hubs.get(id);
    const into = plan.hubOf.get(id);
    if (hub) {
      if (node.foldMemberCount === hub.members.length && node.foldGroupId === hub.groupId && node.foldRung === hub.rung && node.foldedInto === undefined) continue;
      node.foldMemberCount = hub.members.length;
      node.foldGroupId = hub.groupId;
      node.foldRung = hub.rung;
      delete node.foldedInto;
      changed = true;
    } else if (into !== undefined) {
      if (node.foldedInto === into && node.foldMemberCount === undefined && node.foldGroupId === undefined && node.foldRung === undefined) continue;
      node.foldedInto = into;
      delete node.foldMemberCount;
      delete node.foldGroupId;
      delete node.foldRung;
      changed = true;
    } else if (MARKS.some((mark) => node[mark] !== undefined)) {
      for (const mark of MARKS) delete node[mark];
      changed = true;
    }
  }
  return changed;
};

/**
 * Makes the projection's fold links and node marks the plan's, for the nodes the projection
 * holds. Changes the projection only; the caller commits. Returns whether it changed.
 */
export const syncFoldLinks = (brain: GraphologyBrain, projectionRef: GraphProjectionRef): boolean => {
  const projection = projectionRef.current;
  const plan = foldPlanOf(brain);
  const marksChanged = syncFoldMarks(projection, plan);
  const held = heldCount.get(projection) ?? 0;
  if (plan.links.length === 0 && held === 0) return marksChanged;

  const nodeIds = new Set<string>();
  for (const node of projection.nodes) nodeIds.add(String(node.id));
  const existing = new Map<string, BrainLinkAttributes>();
  for (const link of projection.links) {
    if (link.fold === true) existing.set(link.id, link);
  }

  const wanted: BrainLinkAttributes[] = [];
  let changed = false;
  for (const planned of plan.links) {
    if (!nodeIds.has(planned.source) || !nodeIds.has(planned.target)) continue;
    const current = existing.get(planned.id);
    if (current && madeFrom.get(current) === planned) {
      wanted.push(current);
      continue;
    }
    const made = projectionLinkFor(planned);
    madeFrom.set(made, planned);
    wanted.push(made);
    changed = true;
  }
  if (!changed && wanted.length === existing.size) {
    // Someone else took the fold links out (a clear): what is held is what is there.
    heldCount.set(projection, wanted.length);
    return marksChanged;
  }

  // The source links stay as they were; the fold links are the plan's, after them.
  projection.links = projection.links.filter((link) => link.fold !== true).concat(wanted);
  heldCount.set(projection, wanted.length);
  return true;
};

/** Applies the plan's fold links to the projection and commits the structure change. */
export const applyFoldOverlay = ({
  brain,
  projectionRef,
  updateProjectionState,
}: Pick<GraphProjectionContext, "brain" | "projectionRef" | "updateProjectionState">): void => {
  if (syncFoldLinks(brain, projectionRef)) {
    commitStructuralProjectionChange({ brain, projectionRef, updateProjectionState });
  }
};
