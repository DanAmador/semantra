import { BasePanel, type FloatingPanelProps } from "@/features/scene/panels/shared";
import { QueryRegistry } from "@/features/scene/query-explorer/registry/QueryList";
import { CurrentBlockBinding } from "@/features/scene/sequence/CurrentBlockBinding";
import { tourAnchorProps } from "@/features/tour/tourAnchors";

/**
 * The Scene Queries Panel: everyone's, open on the left by default (ticket 072). It lists every query
 * in the Scene (`QueryRegistry`), frozen Group by copies among them; writing a query stays in the
 * command palette. A plain title, with no developer kicker.
 */
export const HierarchyExplorerPanel = (_props: FloatingPanelProps) => (
  <BasePanel disableScrollArea={false}>
    {/* Deliberately anchored on the content wrapper, not BasePanel's outer chrome:
        a tour beat here asks the visitor to switch a query off, so the spotlight
        should land on the interactive rows they click, not the title bar. Joyride
        runs with `spotlightClicks`, so the spotlit box stays clickable either way;
        covering the title chrome instead would highlight text with nothing to do. */}
    <div className="p-2" {...tourAnchorProps("scene-queries-panel")}>
      {/* States which timeline block governs the list below, and whether the
          live queries still match it. See CurrentBlockBinding. */}
      <CurrentBlockBinding />
      <QueryRegistry />
    </div>
  </BasePanel>
);
