import { useEffect } from "react";

import { upgradeStoredDemoTour } from "./demo/installDemoTour";

import { useSequenceStore } from "@/entities/query/store/sequenceStore";

/**
 * Mounted once in the scene, from `SceneSurface`: the tour's own
 * components are not always mounted. Upgrades a stale stored copy of the demo
 * tour the moment it is in the store, whichever comes first: the scene mounting
 * or a workspace hydrate (a share-link boot) landing.
 *
 * Needed at BOOT, not just on install: a returning visitor who ran the old tour
 * restores its query switched on, so the scene is not empty, `SceneEmptyState`
 * (which hosts the invitation) never renders, and `installDemoTour` never runs.
 * They would scrub the old identical tiles forever.
 *
 * Cheap: `upgradeStoredDemoTour` returns at the first line unless a legacy id is
 * present, and once upgraded none is, so the subscription settles immediately.
 * No Joyride import on this path (AGENTS.md rule 8).
 */
export const useUpgradeStoredDemoTour = (): void => {
  useEffect(() => {
    upgradeStoredDemoTour();
    return useSequenceStore.subscribe((state, previous) => {
      if (state.sequences !== previous.sequences) upgradeStoredDemoTour();
    });
  }, []);
};
