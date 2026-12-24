import { lazy, Suspense, useEffect } from "react";

import { useSceneCommandPaletteShortcut } from "./hooks/useSceneCommandPaletteShortcut";
import { markStaticWorkspaceHealthy, sceneStartFresh } from "./persistence/staticWorkspacePersistence";
import { SceneRuntimeControllers } from "./SceneRuntimeControllers";
import { SceneEmptyState } from "./ui/SceneEmptyState";

import { CommandPalette } from "@/features/command-palette/CommandPalette";
import { BlueprintLens } from "@/features/datasets/lens/BlueprintLens";
import { SceneDatasetDropTarget } from "@/features/datasets/ui/SceneDatasetDropTarget";
import { VaultShownLine } from "@/features/host-vault/ui/VaultShownLine";
import { VaultStartCard } from "@/features/host-vault/ui/VaultStartCard";
import { LongPressIndicator } from "@/features/interaction/ui/LongPressIndicator";
import { MarqueeOverlay } from "@/features/interaction/ui/MarqueeOverlay";
import { ShortcutsCheatsheet } from "@/features/interaction/ui/ShortcutsCheatsheet";
import { AmbientCamera } from "@/features/scene/camera/ambient/AmbientCamera";
import { CanvasElements } from "@/features/scene/canvas/CanvasElements";
import { Viewport } from "@/features/scene/canvas/Viewport";
import { DevOnlyPanelsEffect } from "@/features/scene/dock/DevOnlyPanelsEffect";
import { usePanelsMenu } from "@/features/scene/dock/usePanelsMenu";
import { useSimulationStore } from "@/features/scene/graph/simulation/state";
import { TerritoryHoverCard } from "@/features/scene/graph/view/Graph/Territories/TerritoryHoverCard";
import { WalkHint } from "@/features/scene/navigation/WalkHint";
import { PanelContextMenu } from "@/features/scene/panels/shared/PanelContextMenu";
import { useBlockStatsCapture } from "@/features/scene/sequence/useBlockStatsCapture";
import { useLiveOrderedTimelines } from "@/features/scene/sequence/useLiveOrderedTimelines";
import { useSceneSessionStore } from "@/features/scene/state/sceneSessionStore";
import { ActiveJobsIndicator } from "@/features/scene/ui/ActiveJobsIndicator";
import { JobsPopup } from "@/features/scene/ui/JobsPopup";
import { KindLegend } from "@/features/scene/ui/KindLegend";
import { PathModeBanner } from "@/features/scene/ui/PathModeBanner";
import { RunFeedbackChip } from "@/features/scene/ui/RunFeedbackChip";
import { SimulationModeSwitcher } from "@/features/scene/ui/SimulationModeSwitcher";
import { RecordsTripNotice } from "@/features/shell/brand/RecordsTripNotice";
import { SharedSceneNotice } from "@/features/shell/brand/SharedSceneNotice";
import { WorkspaceStrip } from "@/features/shell/brand/WorkspaceStrip";
import { GestureHint } from "@/features/shell/hint/GestureHint";
import { PhoneSelectionChip } from "@/features/shell/inspector/PhoneSelectionChip";
import { SelectionChipSlot } from "@/features/shell/inspector/SelectionChipSlot";
import { ShellErrorBoundary } from "@/features/shell/ShellErrorBoundary";
import { SceneToolbar } from "@/features/shell/toolbar/SceneToolbar";
import { ViewCubeSlot } from "@/features/shell/viewcube/ViewCubeSlot";
import { SceneChromeZones } from "@/features/shell/zones/SceneChromeZones";
import { tourAnchorProps } from "@/features/tour/tourAnchors";
import { useTourStore } from "@/features/tour/tourStore";
import { useUpgradeStoredDemoTour } from "@/features/tour/useUpgradeStoredDemoTour";
import { DevModeEffects, DevModeHotkey } from "@/shared/config/devMode";
import { isEmbedded } from "@/shared/host/currentHost";
import { AppErrorBoundary } from "@/shared/ui/AppErrorBoundary";

// Code-split so Joyride never lands on the eager /scene path (AGENTS.md rule 8).
// `lazy` alone does NOT achieve that: React fires the import() the moment the
// element renders, before the component body can return null, so an
// unconditional <TourRunner/> downloaded Joyride for every /scene visitor. The
// ELEMENT is gated on the tour actually running (see `tourRunning` below), which
// is the only thing that keeps the chunk off the cold path.
const TourRunner = lazy(() => import("@/features/tour/TourRunner"));

interface SceneSurfaceProps {
  sourceId: string;
}

/**
 * The Scene and its chrome (#83): a full-bleed Scene under a grid of layout zones, each overlay
 * mounted into exactly one zone (`features/shell/zones/sceneZones.ts`) so no chrome overlaps
 * another. `DockedSceneLayout` portals it into the Scene's Panel; the Panels live in dockview
 * beside it (spec §3).
 */
export const SceneSurface = ({ sourceId }: SceneSurfaceProps) => {
  const sceneVisible = useSceneSessionStore((s) => s.sceneVisible);
  const panelsMenu = usePanelsMenu();

  useEffect(() => {
    if (!sceneVisible) {
      useSimulationStore.getState().simulationPause();
    } else {
      useSimulationStore.getState().simulationResume();
    }
  }, [sceneVisible]);

  useSceneCommandPaletteShortcut();
  // Every structural change re-arms the settle capture for the current block.
  useBlockStatsCapture();
  useLiveOrderedTimelines();
  // A stale stored copy of the demo tour is upgraded on every Scene, before its steps are shown (it was
  // hosted by the filmstrip).
  useUpgradeStoredDemoTour();

  // Gating the ELEMENT (not just the component body) is what keeps the Joyride
  // chunk off the cold /scene path. Safe against the old mount-point defect:
  // `status` flips only on start/finish/skip, never when the graph gains nodes,
  // so the runner is never unmounted mid-tour the way SceneEmptyState did.
  const tourRunning = useTourStore((s) => s.status === "running");

  return (
    // `bg-slate-950` is the canvas colour in both themes (#131), so the moment before
    // the first WebGL frame shows the same paper or ink the scene then draws.
    // `overflow-clip`, not `overflow-hidden`: a hidden box still scrolls when something past its
    // edge takes focus or a menu opens, and then every piece of chrome sits shifted until a
    // reload (#186). A clipped box cannot scroll at all.
    <div className="relative h-full overflow-clip bg-slate-950 text-slate-50">
      <SceneRuntimeControllers />
      <DevModeEffects />
      <DevOnlyPanelsEffect />
      <DevModeHotkey />

      {/* A scene route has no page heading otherwise; the brand card is a nav. */}
      <h1 className="sr-only">Scene</h1>

      {/* The canvas and what paints over it: a crash here (a lost WebGL
          context, say) shows its own fallback while the chrome below stays
          standing. */}
      <AppErrorBoundary
        variant="scene"
        onHealthy={markStaticWorkspaceHealthy}
        onReset={sceneStartFresh()}
      >
        <div className="absolute inset-0 z-0" {...tourAnchorProps("canvas")}>
          <PanelContextMenu menu={panelsMenu}>
            <Viewport className="h-full w-full">
              <CanvasElements />
            </Viewport>
          </PanelContextMenu>
        </div>

        {/* Inside Obsidian the vault opens with nothing drawn: a small card offers the open note, a
            search or the whole vault, in place of the browser's empty-scene palette. */}
        {isEmbedded() ? <VaultStartCard /> : <SceneEmptyState sourceId={sourceId} />}
        <SceneDatasetDropTarget />

        {/* Gesture overlays: viewport-space (position:fixed, portaled to body) so
            they track the true cursor/touch point rather than the canvas origin. */}
        <MarqueeOverlay />
        <LongPressIndicator />
        <TerritoryHoverCard />
      </AppErrorBoundary>

      <ShellErrorBoundary>
        {/* The Blueprint (#159): drawn straight onto the live canvas, with no card, over all of the
            Scene the chrome leaves free and under the chrome; its dock floats above the chrome. */}
        <BlueprintLens />
        {/* Orbit and Wander (#150), and Wander's progress bar along the Scene's top edge. */}
        <AmbientCamera />
        <SceneChromeZones
          chrome={{
            // The Workspace card, folded into one row of the top bar (spec §8).
            "brand-card": <WorkspaceStrip />,
            // The Scene card's notice slot: a shared Scene, and a row shown from a Dataset's page (#205).
            "shared-scene-notice": (
              <div className="flex min-w-0 max-w-full flex-col items-start gap-2 empty:hidden">
                <SharedSceneNotice />
                <RecordsTripNotice />
              </div>
            ),
            "vault-shown": <VaultShownLine />,
            toolbar: <SceneToolbar />,
            "view-cube-slot": <ViewCubeSlot />,
            inspector: <SelectionChipSlot />,
            "selection-chip": <PhoneSelectionChip />,
            "kind-legend": <KindLegend />,
            "gesture-hint": <GestureHint />,
            "path-banner": <PathModeBanner />,
            "walk-hint": <WalkHint />,
            "run-feedback": <RunFeedbackChip />,
            // Every import, app-wide, in one popup above this source's jobs pill (070).
            "job-popup": <JobsPopup />,
            jobs: <ActiveJobsIndicator sourceId={sourceId} />,
            simulation: <SimulationModeSwitcher />,
          }}
        />
        {/* The tour runner mounts on the Scene's own root, never inside SceneEmptyState (which returns
            null once the graph has nodes, and would unmount the tour as beat 1 succeeds), and only
            while a tour runs (rule 8). It sits inside the shell boundary so a tour crash stays contained. */}
        {tourRunning ? (
          <Suspense fallback={null}>
            <TourRunner />
          </Suspense>
        ) : null}
      </ShellErrorBoundary>

      {/* No <Toaster/> here: AppShell mounts the single app-wide toaster. The command palette is a
          centred pop-up (ticket 071): Cmd-K and `/` open it, and it portals over the Scene, in no zone. */}
      <CommandPalette sourceId={sourceId} />
      <ShortcutsCheatsheet />
    </div>
  );
};
