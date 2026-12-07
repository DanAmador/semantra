/**
 * Where nodes that left the Scene last were (#75), so a node a Query brings back appears where
 * it was instead of somewhere new: toggling a query line off and on, or scrubbing a Timeline,
 * keeps the mental map. A bounded LRU keyed by node id; pure, so the seeding code and its tests
 * own when it is filled and read (see `lifecycleActions.ts`).
 *
 * Memory only decides WHERE a node appears, never WHETHER: the Queries still decide what is in
 * the Scene (AGENTS.md rule 1). It lives in memory for the page session and is never written to
 * the workspace doc (rule 6: nothing status-shaped persists).
 */

export interface RememberedPosition {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/**
 * Cap on remembered nodes. Above the largest Scene the renderer is profiled at (16k nodes in the
 * renderer deep dive, #50), so even a Query holding the whole Scene comes back whole when it is
 * toggled off and on: a smaller cap would recall only the part of one removal that fits, and the
 * rest would bloom somewhere new around it. Each entry is an id and three numbers, a few MB at
 * the cap.
 */
export const POSITION_MEMORY_CAPACITY = 20_000;

export interface PositionMemory {
  readonly capacity: number;
  readonly size: number;
  /** Stores a node's spot as the newest entry, evicting the least recently used past the cap.
   *  A non-finite position is ignored (any earlier spot is kept). */
  remember: (nodeId: string, position: RememberedPosition) => void;
  /** The node's remembered spot, which also makes it the most recently used. */
  recall: (nodeId: string) => RememberedPosition | undefined;
  forget: (nodeId: string) => void;
  clear: () => void;
}

const isFinitePosition = ({ x, y, z }: RememberedPosition) =>
  Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z);

export const createPositionMemory = (capacity: number = POSITION_MEMORY_CAPACITY): PositionMemory => {
  if (!(capacity >= 1)) throw new RangeError(`Position memory needs a cap of at least 1, got ${capacity}`);
  // A Map iterates in insertion order, so its first key is always the least recently used:
  // every write and every hit re-inserts its key at the end.
  const entries = new Map<string, RememberedPosition>();

  return {
    capacity,
    get size() {
      return entries.size;
    },
    remember: (nodeId, position) => {
      if (!isFinitePosition(position)) return;
      entries.delete(nodeId);
      entries.set(nodeId, { x: position.x, y: position.y, z: position.z });
      while (entries.size > capacity) {
        const oldest = entries.keys().next().value as string;
        entries.delete(oldest);
      }
    },
    recall: (nodeId) => {
      const position = entries.get(nodeId);
      if (position === undefined) return undefined;
      entries.delete(nodeId);
      entries.set(nodeId, position);
      return position;
    },
    forget: (nodeId) => {
      entries.delete(nodeId);
    },
    clear: () => {
      entries.clear();
    },
  };
};
