import { useRef, type ReactNode } from "react";

import { SceneFitProvider, useMeasuredSceneFit } from "./sceneFit";
import {
  BOTTOM_ROW_CLASS,
  SCENE_CHROME_ATTR,
  SCENE_ZONE_ATTR,
  SCENE_ZONES_ATTR,
  TOP_ROW_CLASS,
  chromeForZone,
  type SceneChromeId,
  type SceneZoneId,
} from "./sceneZones";

import { SCENE_ROW_ATTR, useSceneObstructionsPublisher } from "@/features/shell/obstructions/useSceneObstructionsPublisher";
import { cn } from "@/shared/lib/utils";

export type SceneChrome = Partial<Record<SceneChromeId, ReactNode>>;

// Each zone is a flex column that stacks its chrome in `SCENE_CHROME_ZONES`
// order. Zones and wrappers never take pointer events themselves: the chrome
// inside opts in, so the empty parts of a zone stay click-through to the canvas.
const ZONE_CLASS: Record<SceneZoneId, string> = {
  "top-left": "flex min-w-0 shrink flex-col items-start gap-2",
  "top-right": "flex min-w-0 shrink-0 flex-col items-end gap-2",
  "right-dock": "flex min-h-0 min-w-0 flex-col items-end",
  timeline: "flex min-w-0 flex-col items-center gap-2",
  "bottom-left": "flex min-w-0 flex-col items-start justify-end gap-2",
  "bottom-right": "flex min-w-0 flex-col items-end justify-end gap-2",
};

const ITEM_CLASS: Record<SceneZoneId, string> = {
  "top-left": "pointer-events-none flex max-w-full min-w-0",
  "top-right": "pointer-events-none flex max-w-full min-w-0 justify-end",
  "right-dock": "pointer-events-none flex h-full min-h-0 w-full max-w-full justify-end",
  timeline: "pointer-events-none flex w-full min-w-0 justify-center",
  "bottom-left": "pointer-events-none flex max-w-full min-w-0",
  "bottom-right": "pointer-events-none flex max-w-full min-w-0 justify-end",
};

// The bottom row is one grid of two columns at every width (spec R1): the left zone at the left, the
// right zone at the right (the query bar's middle column went with the bar, ticket 073). Nothing
// stacks or moves into another zone's place; a Scene with less room folds what is inside each bar
// (`sceneFit.ts`). The zones are in the document in the order they are seen, so Tab walks them as
// they read (#185).
const BOTTOM_ZONES = ["bottom-left", "bottom-right"] as const;
const BOTTOM_ZONE_CLASS: Partial<Record<SceneZoneId, string>> = {
  "bottom-left": "justify-self-start",
  "bottom-right": "justify-self-end",
};

const Zone = ({
  id,
  chrome,
  className,
}: {
  id: SceneZoneId;
  chrome: SceneChrome;
  className?: string;
}) => (
  <div {...{ [SCENE_ZONE_ATTR]: id }} className={cn("pointer-events-none", ZONE_CLASS[id], className)}>
    {chromeForZone(id).map((chromeId) =>
      chrome[chromeId] == null ? null : (
        <div key={chromeId} {...{ [SCENE_CHROME_ATTR]: chromeId }} className={ITEM_CLASS[id]}>
          {chrome[chromeId]}
        </div>
      ),
    )}
  </div>
);

/**
 * The scene's chrome, laid out as a grid over the full-bleed Scene (#83):
 * a top row (the Workspace strip left, toolbar right), the middle row (the selection chip), the
 * band (path and run chips, the selection chip in a narrow Scene), and a bottom row (legend and hint left; running jobs and the layout corner right). Rows size to their content and the middle row takes the rest, so no zone
 * can overlap another; the bottom row is held to what the screen has left (#200). See `sceneZones.ts` for the assignment table.
 */
export const SceneChromeZones = ({ chrome }: { chrome: SceneChrome }) => {
  const rootRef = useRef<HTMLDivElement>(null);
  const topRowRef = useRef<HTMLDivElement>(null);
  // The top bar fits the Scene's own width (spec R1 and R2; `sceneFit.ts`): the strip takes what the
  // toolbar leaves, and parts of both fold away as the Scene narrows, so the row never wraps. It also
  // measures the Scene's height from this root, and writes it as `--scene-h` here for the chrome's
  // height caps (scene-ux R1).
  const fit = useMeasuredSceneFit(topRowRef, true, rootRef);
  // What the chrome covers, for camera framing (#86).
  useSceneObstructionsPublisher(rootRef);

  return (
    <SceneFitProvider value={fit}>
      <div
        ref={rootRef}
        {...{ [SCENE_ZONES_ATTR]: "" }}
        // The plugin's stylesheet lifts the Filters card above the layout pill where there is one.
        data-has-simulation={chrome.simulation == null ? undefined : ""}
        // The bottom row sizes to its content only while the screen has that much left under the top
        // row and the band. Past that it is held to what is left, and the Filters card scrolls
        // inside it instead of pushing off the screen (#200).
        className="pointer-events-none absolute inset-0 z-10 grid grid-rows-[auto_minmax(0,1fr)_auto_minmax(0,auto)] gap-2 p-3"
      >
        {/* The top row never wraps (spec R1): the toolbar's zone keeps what it draws and the strip's
            zone shrinks, so the strip's own folds (`sceneFit.ts`) make the room instead of a wrap. */}
        <div ref={topRowRef} {...{ [SCENE_ROW_ATTR]: "top" }} className={TOP_ROW_CLASS}>
          <Zone id="top-left" chrome={chrome} />
          <Zone id="top-right" chrome={chrome} className="ml-auto" />
        </div>
        {/* This row takes what the other rows leave. The Panels live beside the Scene in
            dockview (spec §3), so the row holds only the selection chip. */}
        <div className="relative grid min-h-0 min-w-0 grid-cols-1 gap-2">
          <Zone id="right-dock" chrome={chrome} />
        </div>
        <Zone id="timeline" chrome={chrome} />
        {/* The bottom row: the Filters and hint left, jobs and the layout corner right, at every
            width. It is the row that gives when it is held to the screen (#200): the rows above it
            keep their height. */}
        <div {...{ [SCENE_ROW_ATTR]: "bottom" }} className={BOTTOM_ROW_CLASS}>
          {BOTTOM_ZONES.map((id) => (
            <Zone key={id} id={id} chrome={chrome} className={BOTTOM_ZONE_CLASS[id]} />
          ))}
        </div>
      </div>
    </SceneFitProvider>
  );
};
