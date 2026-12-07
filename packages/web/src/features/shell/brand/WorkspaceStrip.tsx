import { STRIP_CLASS } from "./stripStyles";

import { FloatingHudSurface } from "@/features/scene/panels/shared/FloatingHudSurface";
import { CurrentBlockTitle } from "@/features/scene/sequence/CurrentBlockTitle";
import { WorkspaceMenu } from "@/features/shell/toolbar/WorkspaceMenu";
import { useSceneFit } from "@/features/shell/zones/sceneFit";

/**
 * The Workspace card as one row of the docked top bar (spec §8, R22; ticket quiet-scene/132): the
 * Workspace menu's button (the brand mark, the Workspace's name and its state; the menu holds the
 * Datasets, Save and the Workspace overview, `WorkspaceMenu`) and the current timeline step's title.
 * The Scene Queries and Timeline Panels are the View menu's rows.
 *
 * It shrinks sideways with the Scene's width, not the window's (`sceneFit.ts`): the step title goes
 * below 37 rem and the name below 36.5 (the mark alone is then the menu's button, with a touch
 * target's size on a phone). The mark never shrinks.
 */
export const WorkspaceStrip = () => {
  const fit = useSceneFit();
  return (
    <FloatingHudSurface as="nav" shape="panel" aria-label="Scene" className={STRIP_CLASS}>
      <WorkspaceMenu />
      {fit.stepTitle ? (
        <div className="min-w-0 shrink-[8] overflow-hidden empty:hidden">
          <CurrentBlockTitle />
        </div>
      ) : null}
    </FloatingHudSurface>
  );
};
