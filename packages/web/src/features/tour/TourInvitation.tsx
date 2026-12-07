import { DEMO_TOUR_SEQUENCE_ID } from "./demo/demoTour";
import { installDemoTour } from "./demo/installDemoTour";
import { useTourStore } from "./tourStore";

import { useSavedSceneOfferStore } from "@/features/scene/persistence/savedSceneOffer";
import { isEmbedded } from "@/shared/host/currentHost";
import { useSessionQueryActivityStore } from "@/shared/store/sessionQueryActivityStore";

/**
 * Whether the tour is on offer. It is the first row of the palette while the Scene is empty (the
 * card no longer carries a button of its own); the palette asks, so the row goes with the empty
 * Scene. The RUNNER must not be mounted here for that same reason: see the note at the top of
 * `TourRunner.tsx`.
 */
export const useTourOffered = (): boolean => {
  // Gated on `status` and `completedTourIds`, NEVER on `activeSequenceId`: the
  // store deliberately leaves that set after a tour ends, so reading it here
  // would suppress the invitation for someone who abandoned the tour.
  const completed = useTourStore((s) => s.completedTourIds);
  const status = useTourStore((s) => s.status);

  // A returning visitor offered their saved Scene is not new here: one welcome at a time.
  const savedSceneOffered = useSavedSceneOfferStore((s) => s.saved !== null);
  const hasRunQuery = useSessionQueryActivityStore((s) => s.hasRunQuery);

  // The tour imports the sample graph, a file the app serves; a host such as Obsidian serves none.
  if (isEmbedded()) return false;
  if (status === "running" || completed.includes(DEMO_TOUR_SEQUENCE_ID)) return false;
  if (savedSceneOffered && !hasRunQuery) return false;
  return true;
};

/**
 * Starts the tour. Also warms the runner chunk: the local import and the SPARQL round-trip race in
 * parallel, and the chunk wins comfortably, so Joyride is mounted and waiting by the time the first
 * path materializes.
 */
export const startDemoTour = (): void => {
  // Warm only. `SceneSurface`'s `lazy()` is the real load path, so a
  // failure here costs nothing but an unhandled rejection, and this project's
  // console budget is zero. A stale deploy serving a 404 for the old chunk
  // hash is the realistic way that happens.
  void import("./TourRunner").catch(() => {});
  // MUST precede `start()`. The runner derives its beats from the sequence
  // store's ACTIVE sequence, and with no beats to show it calls `abandon()`,
  // so starting first would end the tour instantly.
  installDemoTour();
  useTourStore.getState().start(DEMO_TOUR_SEQUENCE_ID);
};
