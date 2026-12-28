import { useEffect, useState } from "react";

import { useGraphStore } from "@/entities/brain/store";
import { useGraphEvents } from "@/entities/brain/store/useGraphEvents";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import { CommandPaletteContent } from "@/features/command-palette/CommandPalette";
import { useCommandPaletteStore } from "@/features/command-palette/commandPaletteStore";
import { ContinueSavedSceneOffer } from "@/features/scene/persistence/ContinueSavedSceneOffer";
import { useRestoreProgressStore } from "@/features/scene/query-explorer/restoreProgressStore";
import { useEmptySceneOfferSlot } from "@/features/scene/ui/emptySceneOfferSlot";
import { useSceneObstructionsStore } from "@/features/shell/obstructions/sceneObstructions";
import { useActiveJobs } from "@/features/workspace/hooks/useActiveJobs";
import { usePointerCapability } from "@/shared/hooks/usePointerCapability";
import { clearTimeout, setTimeout } from "@/shared/lib/timers";
import { cn } from "@/shared/lib/utils";

/**
 * How long a pop-up run may be idle (no job running, no node yet) before the card comes back.
 * ~300 ms rather than one rAF: a run's job starts and its nodes land a few frames after the
 * pop-up closes, and a card that flashes back in that gap is the bug (ticket 083).
 */
const RUN_RELEASE_GRACE_MS = 300;
const DEFAULT_BAR_CLEARANCE_PX = 64;
const EMPTY_SCENE_PLACEHOLDER = "Search Wikidata, or type a command";

interface SceneEmptyStateProps {
  sourceId: string;
}

/**
 * The empty-scene embed's layout state. `null` means "don't render at all" (nodes
 * have materialized); `"centered"` is the full-screen overlay. Pure by design so
 * the decision is unit-testable without mounting the graph store.
 */
export type SceneEmptyStateLayout = "centered";

export function resolveEmptyStateLayout(
  hasMaterializedNodes: boolean,
  // #61: a restore in flight means the scene is coming back; the card must not cover it.
  restoring = false
): SceneEmptyStateLayout | null {
  return hasMaterializedNodes || restoring ? null : "centered";
}

/**
 * The empty-scene overlay. "Quick start" cards live inside {@link CommandPaletteContent},
 * so this embed and the Cmd-K pop-up render the same suggestions and run the same commands from
 * one component (ticket 071: the box hosts the content rather than handing its text to the pop-up).
 * This shell only supplies the one glass frame, the "hide once scene has nodes" gate and the place
 * under the field for the sample and the file picker (`emptySceneOfferSlot`). The tour is the
 * palette's first row while the Scene is empty (ticket semantra/quiet-scene/133).
 */
export const SceneEmptyState = ({ sourceId }: SceneEmptyStateProps) => {
  const [query, setQuery] = useState("");
  const [isActive, setIsActive] = useState(false);
  const pointerCapability = usePointerCapability();
  // Yield the surface once a command has been dispatched (the scene is the payoff;
  // the jobs chip carries run feedback). Re-arms when nodes materialize.
  const [dismissed, setDismissed] = useState(false);

  // This box is the palette's input on the empty Scene (ticket 071): the Cmd-K and `/` pop-up renders
  // this SAME composer in a centred dialog. While the pop-up is open the box yields entirely,
  // otherwise two identical composers stack on screen.
  const paletteOpen = useCommandPaletteStore((s) => s.isOpen);
  // A command run from the pop-up on an empty Scene: the card stays away while the run goes
  // (ticket 083; the jobs pill carries the feedback) instead of coming back, composer open, over a bare Scene.
  const runCount = useCommandPaletteStore((s) => s.runCount);
  const [settledRunCount, setSettledRunCount] = useState(runCount);
  const setOfferSlot = useEmptySceneOfferSlot((s) => s.setSlot);

  const attachedSources = useSceneDataSourceStore((s) => s.attachedSources);
  const activeSourceId = sourceId || Array.from(attachedSources.keys())[0] || "";

  const brain = useGraphStore((s) => s.brain);
  const [hasMaterializedNodes, setHasMaterializedNodes] = useState(() => brain.graph.order > 0);
  // Autofocus the prompt only on a real first visit. Once the scene has had
  // nodes, a card that comes back (an undo or a clear emptied the scene) must
  // not grab the keyboard, or Shift+Cmd+Z types into it instead of redoing.
  const [hadNodes, setHadNodes] = useState(() => brain.graph.order > 0);

  useGraphEvents({
    structuralChange: () => {
      const hasNodes = brain.graph.order > 0;
      setHasMaterializedNodes(hasNodes);
      if (hasNodes) {
        setDismissed(false);
        setHadNodes(true);
        // The command that filled the scene is done; a card that comes back
        // later starts empty rather than holding that old text.
        setQuery("");
      }
    },
  });

  // The hold ends when the run ends with the Scene still bare: no job running (the jobs pill's own
  // list) for a short grace. A run that failed, ended empty or never started a job all land here;
  // a job that starts or finishes inside the grace restarts it. Opening the palette again also ends it.
  const jobRunning = useActiveJobs(null).some((job) => job.state === "running");
  useEffect(() => {
    if (paletteOpen) {
      setSettledRunCount(runCount);
      return;
    }
    if (jobRunning || settledRunCount === runCount) return;
    const timer = setTimeout(() => setSettledRunCount(runCount), RUN_RELEASE_GRACE_MS);
    return () => clearTimeout(timer);
  }, [paletteOpen, runCount, settledRunCount, jobRunning]);
  // Derived in render, so the card never paints for the frame between the pop-up closing and an effect.
  if (hasMaterializedNodes && settledRunCount !== runCount) setSettledRunCount(runCount);
  const heldForRun = settledRunCount !== runCount;
  // A card that comes back after a held run is not a first visit: its composer must not grab focus,
  // or its suggestion list opens again over the card (ticket 087).
  const [hadRun, setHadRun] = useState(false);
  if (heldForRun && !hadRun) setHadRun(true);

  const restoring = useRestoreProgressStore((s) => s.active);
  const obstructions = useSceneObstructionsStore((s) => s.obstructions);
  const layout = resolveEmptyStateLayout(hasMaterializedNodes, restoring);

  if (layout === null || paletteOpen || dismissed || heldForRun) return null;

  const hasMeasuredBars =
    obstructions !== null && obstructions.height > 0 && obstructions.bottom > obstructions.top;
  const topInset = hasMeasuredBars ? obstructions.top : DEFAULT_BAR_CLEARANCE_PX;
  const bottomInset = hasMeasuredBars
    ? Math.max(0, obstructions.height - obstructions.bottom)
    : DEFAULT_BAR_CLEARANCE_PX;

  return (
    // Stays between the top and bottom chrome bars at every width and scrolls inside itself when
    // short (scene-ux R22, ui-audit/325).
    <div
      style={{ top: topInset, bottom: bottomInset }}
      className={cn(
        // z-20: over the scene chrome (the zones root is z-10) but under every
        // portal (z-50: menus, Share, the cheatsheet) and the tour.
        "pointer-events-none absolute inset-x-0 z-20 flex items-center justify-center px-4 py-3 transition-all duration-300"
      )}
    >
      <section
        aria-live="polite"
        data-empty-state-layout={layout}
        className={cn(
          "pointer-events-auto max-h-full w-full max-w-[34rem] overflow-y-auto overscroll-contain rounded-2xl border border-border bg-card/95 p-4 text-card-foreground shadow-xl shadow-black/15 backdrop-blur-xl transition-all duration-300",
          isActive ? "scale-100" : "scale-[0.99]"
        )}
      >
        <ContinueSavedSceneOffer />
        <div>
          <CommandPaletteContent
            sourceId={activeSourceId}
            query={query}
            setQuery={setQuery}
            placeholder={EMPTY_SCENE_PLACEHOLDER}
            // A finger's focus opens the keyboard over half the Scene: on a touch screen the
            // person taps the field when they want to type.
            autoFocus={!hadNodes && !hadRun && pointerCapability === "fine"}
            inline
            className="h-auto bg-transparent border-none shadow-none"
            onActiveChange={setIsActive}
            onClose={() => setDismissed(true)}
          />
        </div>
        {/* The examples, Import and tour link `SceneDatasetDropTarget` portals in. */}
        <div ref={setOfferSlot} data-empty-scene-offer-slot="" className="mt-3 empty:hidden" />
      </section>
    </div>
  );
};
