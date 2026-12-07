import { Check, History } from "lucide-react";

import { blockDrift } from "@/entities/query/model/querySequence";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { selectCurrentBlock, useSequenceStore } from "@/entities/query/store/sequenceStore";
import { blockTitle } from "@/features/scene/sequence/blockNaming";
import { recaptureBlockFromScene } from "@/features/scene/sequence/blockRecapture";

/**
 * Binds the Scene Queries panel to the timeline.
 *
 * Query state is authoritative for what is on screen; a block is an explicit
 * snapshot of it. Those two can disagree the instant someone toggles a query
 * here, and that disagreement used to be completely invisible — the edit was
 * silently reverted the next time the block was clicked, because `goToBlock`
 * reconciles the scene back to `block.enables`.
 *
 * So this states which block governs the current scene, whether the live queries
 * still match it, and offers the one action that resolves the difference. Nothing
 * here reconciles the scene: recapture moves the BLOCK to the queries, never the
 * other way round, so the panel can never yank the graph out from under an edit.
 *
 * Renders nothing when the visitor isn't on a block — the panel is fully usable
 * without a sequence and must not grow chrome for a feature nobody has started.
 */
export const CurrentBlockBinding = () => {
  const block = useSequenceStore(selectCurrentBlock);
  const currentBlockIndex = useSequenceStore((s) => s.currentBlockIndex);
  const queries = useNamedQueryStore((s) => s.queries);

  if (!block || currentBlockIndex === null) return null;

  const drift = blockDrift(block, queries);
  const label = blockTitle(block, currentBlockIndex);
  const changeCount = drift.added.length + drift.removed.length;

  return (
    <div className="mb-2 flex items-center gap-2 rounded-lg border border-slate-800 bg-slate-900/40 px-2.5 py-1.5 text-[11px]">
      <History className="h-3 w-3 shrink-0 text-slate-400" aria-hidden="true" />
      <span className="min-w-0 flex-1 truncate text-slate-300">
        Step <span className="font-medium text-slate-100">{label}</span>
      </span>
      {drift.drifted ? (
        <>
          <span className="shrink-0 text-violet-300">
            {changeCount} unsaved {changeCount === 1 ? "change" : "changes"}
          </span>
          <button
            type="button"
            onClick={() => recaptureBlockFromScene(block.id)}
            className="shrink-0 rounded-md border border-violet-500/40 bg-violet-500/10 px-2 py-0.5 font-medium text-violet-200 transition-colors hover:bg-violet-500/20 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-violet-400"
            // The visible text is "Update block", the same verb as the tile
            // menu's overwrite, so the one action has one name everywhere. The
            // accessible name carries which block it targets, since a screen
            // reader hears the button out of the context of the row it sits in.
            aria-label={`Update ${label} from the current scene`}
          >
            Update block
          </button>
        </>
      ) : (
        <span className="flex shrink-0 items-center gap-1 text-slate-400">
          <Check className="h-3 w-3" aria-hidden="true" />
          in sync
        </span>
      )}
    </div>
  );
};
