import { upsertLocalizedTugs } from "../attractTugLowering";

import type { FoldPlan } from "./foldPlan";

import { now } from "@/shared/lib/deterministicClock";

/**
 * Opening a Group (ticket semantra/supernodes/045): its other members and their links come back
 * around the hub that stood for them, with the expand tug `expandNode` gives a leaf fold's
 * neighbours (`direction: "out"` around the hub, the same strength and ring). The members were
 * frozen where they were when the fold hid them (a hidden node is not simulated), so the tug
 * gathers them round the hub's place now, and the forces take over after it. Collapsing has no
 * tug: the hidden members stay put, which is what keeps the Group's territory where it was.
 */

/** A tug does not run over more nodes than this in one press: past it, the members come back on the forces alone. */
export const FOLD_TUG_MAX_NODES = 4_000;
const FOLD_TUG_DURATION_MS = 320;

export interface ReleasedGroup {
  /** The hub the members were hidden behind; it is still shown. */
  hub: string;
  nodeIds: string[];
}

const byCode = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

const NO_NODES: ReadonlySet<string> = new Set();

/**
 * The members `before` hid behind a hub that `after` shows, by hub. A member still hidden (behind
 * a finer hub, as when a bigger Group opens) is not released, and neither are members whose hub
 * is hidden now (the Group folded into a bigger one). `hidden` is what other Queries hide: such a
 * node is neither a member that comes back nor a hub to gather them round, and a tug that named
 * one would un-hide it (a tug's nodes are an `attract` witness). Pure.
 */
export const releasedMembers = (
  before: FoldPlan,
  after: FoldPlan,
  hidden: ReadonlySet<string> = NO_NODES
): ReleasedGroup[] => {
  const byHub = new Map<string, string[]>();
  for (const [member, hub] of before.hubOf) {
    if (after.hubOf.has(member) || after.hubOf.has(hub) || hidden.has(member) || hidden.has(hub)) continue;
    const list = byHub.get(hub);
    if (list) list.push(member);
    else byHub.set(hub, [member]);
  }
  return [...byHub]
    .map(([hub, nodeIds]) => ({ hub, nodeIds: nodeIds.sort(byCode) }))
    .sort((a, b) => byCode(a.hub, b.hub));
};

/** Tugs the members an opening press brings back out around their hubs. */
export const releaseOpenedGroups = (before: FoldPlan, after: FoldPlan, hidden: ReadonlySet<string> = NO_NODES): void => {
  const released = releasedMembers(before, after, hidden);
  const total = released.reduce((sum, group) => sum + group.nodeIds.length, 0);
  if (total === 0 || total > FOLD_TUG_MAX_NODES) return;
  const startedAt = now();
  // One call for every Group: each call copies the active tugs and wakes the simulation.
  upsertLocalizedTugs(
    released.map(({ hub, nodeIds }) => ({
      id: `fold-open:${hub}:${startedAt}`,
      targetNodeId: hub,
      nodeIds,
      direction: "out" as const,
      durationMs: FOLD_TUG_DURATION_MS,
      startedAt,
      strength01: 0.72,
      damping01: 0.55,
      radius01: 0.35,
    }))
  );
};
