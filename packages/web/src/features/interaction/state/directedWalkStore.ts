import { create } from "zustand";

import type { WalkChoices, WalkHeading } from "@/features/interaction/lib/arrowWalk";

/**
 * The arrow keys' directed walk (`walkSelection.ts`): where it stands, which way it heads, its
 * choices there, the trail it took and how far ahead it shows. Transient UI state, never written to
 * the brain; the Scene reads it through system queries (the picked note's label, the fade that keeps
 * only the trail and the reach, the hide of the other links, the trail's path look).
 */
export interface DirectedWalk {
  /** The node the walk stands at. */
  anchor: string;
  heading: WalkHeading;
  choices: WalkChoices;
  /**
   * The steps Up took, oldest first (ticket semantra/obsidian-demo/153): the node the walk started
   * at, then each node it reached; `edgeKeys[i]` is the link from `nodeIds[i]` to `nodeIds[i + 1]`.
   */
  trail: { nodeIds: string[]; edgeKeys: string[] };
  /** How many steps ahead along the heading stay shown, `WALK_DEPTH_MIN`..`WALK_DEPTH_MAX`. */
  depth: number;
  /** The links off the trail and the reach hide (true) or fade (false, the default). */
  hideRest: boolean;
}

export const WALK_DEPTH_MIN = 1;
export const WALK_DEPTH_MAX = 5;

export const useDirectedWalkStore = create<{ walk: DirectedWalk | null }>(() => ({ walk: null }));
