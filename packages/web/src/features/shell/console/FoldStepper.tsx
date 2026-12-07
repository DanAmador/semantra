import { Minus, Plus } from "lucide-react";
import { useMemo } from "react";

import { useGraphStore } from "@/entities/brain/store";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { shortcutKeysOf } from "@/features/interaction/adapters/sceneShortcuts";
import { canCollapseCommunities, canExpandCommunities, layerFoldOf } from "@/features/interaction/lib/communityFold";
import { collapseAll, expandOneLayer } from "@/features/interaction/lib/groupFold";
import { useGroupingAlgorithmRevision } from "@/features/scene/derivation/groupings/useGroupingAlgorithmRevision";
import { cn } from "@/shared/lib/utils";

const STEP =
  "inline-flex shrink-0 items-center justify-center rounded-lg border border-border bg-card text-muted-foreground transition-colors hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-40";

/** Desktop keeps the 28px step; a phone gets the 40px touch floor (in px, because rem is 13px on a phone and h-10 would be 32.5px). */
const STEP_SIZE = { desktop: "h-7 w-7", phone: "h-[40px] w-[40px]" } as const;

const groups = (count: number, verb: string): string => `${count} ${count === 1 ? "Group" : "Groups"} ${verb}`;

/** "1 Group folded", "2 Groups opened": the Groups the fold holds shut or opened on their own. */
const ownLabel = ({ open, shut }: { open: number; shut: number }): string =>
  [shut > 0 ? groups(shut, "folded") : "", open > 0 ? groups(open, "opened") : ""].filter(Boolean).join(", ");

/**
 * The layer stepper (ticket semantra/supernodes/046): beside Arrange and Outline in the Group menu,
 * the same two presses as the C and X keys. Plus folds one layer up, into fewer and bigger hubs;
 * minus opens one layer back toward every node. Nothing when the live Grouping has no layers yet.
 */
export const FoldStepper = ({ className, variant = "desktop" }: { className?: string; variant?: "desktop" | "phone" }) => {
  const brain = useGraphStore((state) => state.brain);
  const queries = useNamedQueryStore((state) => state.queries);
  // A Louvain result landing gives the Grouping its layers.
  const algorithms = useGroupingAlgorithmRevision();
  const fold = useMemo(
    () => layerFoldOf(brain, queries),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `algorithms` is a cache-bust: the layers come from a result.
    [brain, queries, algorithms]
  );
  if (!fold) return null;
  const own = fold.own ? ownLabel(fold.own) : "";
  const collapseKey = shortcutKeysOf("collapse-groups");
  const expandKey = shortcutKeysOf("expand-groups");
  return (
    <div role="group" aria-label="Layer" className={cn("inline-flex items-center gap-1", className)}>
      <button
        type="button"
        aria-label="Expand one layer"
        aria-keyshortcuts={expandKey}
        title={`Expand one layer, toward every node (${expandKey})`}
        disabled={!canExpandCommunities(fold)}
        onClick={() => expandOneLayer()}
        className={cn(STEP, STEP_SIZE[variant])}
      >
        <Minus aria-hidden className="h-3.5 w-3.5" />
      </button>
      <span aria-live="polite" className="min-w-[4.5rem] whitespace-nowrap text-center font-mono text-xs tabular-nums text-muted-foreground">
        {fold.layer === 0 && !own ? "All nodes" : `Level ${fold.layer} of ${fold.rungs}${own ? ` \u00b7 ${own}` : ""}`}
      </span>
      <button
        type="button"
        aria-label="Collapse one layer"
        aria-keyshortcuts={collapseKey}
        title={`Collapse every Group into its hub, one layer up (${collapseKey})`}
        disabled={!canCollapseCommunities(fold)}
        onClick={() => collapseAll()}
        className={cn(STEP, STEP_SIZE[variant])}
      >
        <Plus aria-hidden className="h-3.5 w-3.5" />
      </button>
    </div>
  );
};
