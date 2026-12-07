import { Navigation } from "lucide-react";

import { useGraphStore } from "@/entities/brain/store";
import { walkHintText, walkTrailText } from "@/features/interaction/lib/arrowWalk";
import { useDirectedWalkStore } from "@/features/interaction/lib/walkSelection";

/**
 * The directed walk's one line (tickets semantra/obsidian-demo/152, 153): the trail it took as a
 * breadcrumb, then its heading, which choice is picked and where Up goes (or how to turn when there
 * is nowhere to go), how far ahead it shows, and "Hidden" while the rest is hidden. Shown while a
 * walk stands at the selected node (the arrow keys start one; it ends when the selection moves elsewhere).
 */
export const WalkHint = () => {
  const walk = useDirectedWalkStore((state) => state.walk);
  if (!walk) return null;
  const brain = useGraphStore.getState().brain;
  const labelOf = (id: string) => brain.getNodeLabel(id) ?? id;
  const { ids, pick } = walk.choices;
  const picked = ids[pick];
  const state = walkHintText(walk.heading, pick, ids.length, picked === undefined ? null : labelOf(picked), {
    depth: walk.depth,
    hidden: walk.hideRest,
  });
  const trail = walkTrailText(walk.trail.nodeIds.map(labelOf));
  const text = trail ? `${trail} · ${state}` : state;
  return (
    <div
      role="status"
      className="pointer-events-auto flex max-w-full items-center gap-2 rounded-full border border-white/10 bg-slate-900/85 px-3 py-1 text-[12px] text-slate-200 shadow-lg shadow-black/40 backdrop-blur-sm"
    >
      <Navigation className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
      <span className="min-w-0 truncate" title={text}>
        {text}
      </span>
    </div>
  );
};
