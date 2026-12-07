/**
 * Where Wander goes next (ticket semantra/obsidian-demo/150). Pure: the caller hands in the nodes
 * the Scene shows, their neighbours and a random source, and keeps the returned state for the
 * next hop.
 */

export interface TrailState {
  /** The node Wander stands on, or null before the first hop. */
  current: string | null;
  /** The trail from its first node to the one before `current`: where a dead end backs up to. */
  stack: readonly string[];
  /** Every node this round has stood on. Cleared once all of them have been. */
  visited: ReadonlySet<string>;
}

export const EMPTY_TRAIL: TrailState = { current: null, stack: [], visited: new Set() };

const pick = <T,>(items: readonly T[], random: () => number): T =>
  items[Math.min(items.length - 1, Math.floor(random() * items.length))]!;

/**
 * Trails: a depth-first walk. From the current node to a neighbour not visited yet; at a dead end,
 * back up the trail to the nearest node that still has one and go there. When the trail has
 * nothing left, start a new one at a random node not visited; when every node has been visited,
 * start over. So no node repeats until all of them have been seen.
 */
export const nextTrailStep = (
  state: TrailState,
  nodeIds: readonly string[],
  neighbours: (id: string) => readonly string[],
  random: () => number = Math.random,
): { next: string | null; state: TrailState } => {
  if (nodeIds.length === 0) return { next: null, state: EMPTY_TRAIL };
  const shown = new Set(nodeIds);
  const visited = new Set([...state.visited].filter((id) => shown.has(id)));
  const stack = state.stack.filter((id) => shown.has(id));
  const go = (next: string, trail: string[]) => {
    visited.add(next);
    return { next, state: { current: next, stack: trail, visited } };
  };

  const current = state.current !== null && shown.has(state.current) ? state.current : null;
  // A current node the Scene stopped showing backs up the trail like a dead end.
  for (let at: string | undefined = current ?? stack.pop(); at !== undefined; at = stack.pop()) {
    const fresh = neighbours(at).filter((id) => shown.has(id) && !visited.has(id));
    if (fresh.length > 0) return go(pick(fresh, random), [...stack, at]);
  }

  const left = nodeIds.filter((id) => !visited.has(id));
  if (left.length > 0) return go(pick(left, random), []);
  // Every node seen: a new round, from anywhere but here.
  visited.clear();
  const others = nodeIds.filter((id) => id !== current);
  return go(pick(others.length > 0 ? others : nodeIds, random), []);
};

/** Random: any shown node but the current one. */
export const nextRandomNode = (
  current: string | null,
  nodeIds: readonly string[],
  random: () => number = Math.random,
): string | null => {
  if (nodeIds.length === 0) return null;
  const others = nodeIds.filter((id) => id !== current);
  return pick(others.length > 0 ? others : nodeIds, random);
};
