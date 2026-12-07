import type { ReactNode } from "react";

import { ColourChoices } from "./ColourChoices";
import { FILTERS_COPY } from "./filtersCopy";
import { formatPercent, formatTimes, LookSlider } from "./LookSlider";
import { RowMenu, RowMenuActions, RowMenuHeading, RowMenuItem } from "./RowMenu";

import { SCENE_NODE_TYPE_PALETTE } from "@/features/scene/canvas/sceneTheme";
import { useGraphVisualStyleStore } from "@/features/scene/graph/style/graphVisualStyleStore";
import { SCENE_LOOK_LIMITS } from "@/features/scene/graph/style/sceneLook";

export type LookPart = "node" | "link" | "territory";

const PART_LABEL: Record<LookPart, string> = {
  node: FILTERS_COPY.nodes,
  link: FILTERS_COPY.links,
  territory: FILTERS_COPY.groups,
};

const NodesLook = () => {
  const look = useGraphVisualStyleStore((state) => state.look.node);
  const { setLook } = useGraphVisualStyleStore.getState();
  return (
    <>
      <div className="flex flex-col gap-3">
        <LookSlider
          label={FILTERS_COPY.size}
          value={look.size}
          {...SCENE_LOOK_LIMITS.nodeSize}
          format={formatTimes}
          onChange={(size) => setLook("node", { size })}
        />
        <LookSlider
          label={FILTERS_COPY.opacity}
          value={look.opacity}
          {...SCENE_LOOK_LIMITS.nodeOpacity}
          format={formatPercent}
          onChange={(opacity) => setLook("node", { opacity })}
        />
      </div>
      <RowMenuActions>
        {/* Only what the label names: every kind's own look stays (its row's Reset clears that). */}
        <RowMenuItem onSelect={() => setLook("node", { size: 1, opacity: 1 })}>{FILTERS_COPY.resetSizesAndOpacities}</RowMenuItem>
      </RowMenuActions>
    </>
  );
};

const LinksLook = () => {
  const look = useGraphVisualStyleStore((state) => state.look.link);
  const { setLook } = useGraphVisualStyleStore.getState();
  return (
    <>
      <ColourChoices
        label="all links"
        colours={SCENE_NODE_TYPE_PALETTE}
        color={look.color ?? undefined}
        changed={look.color !== null}
        placeholder="Theme ink"
        onPick={(color) => setLook("link", { color })}
        onReset={() => setLook("link", { color: null })}
      />
      <div className="flex flex-col gap-3 border-t border-white/10 pt-2.5">
        <LookSlider
          label={FILTERS_COPY.width}
          value={look.width}
          {...SCENE_LOOK_LIMITS.linkWidth}
          format={formatTimes}
          onChange={(width) => setLook("link", { width })}
        />
        <LookSlider
          label={FILTERS_COPY.opacity}
          value={look.opacity}
          {...SCENE_LOOK_LIMITS.linkOpacity}
          format={formatPercent}
          onChange={(opacity) => setLook("link", { opacity })}
        />
      </div>
      <RowMenuActions>
        {/* Every link's own colour, width and opacity; each relation's look stays. */}
        <RowMenuItem onSelect={() => setLook("link", { color: null, width: 1, opacity: 1 })}>{FILTERS_COPY.reset}</RowMenuItem>
      </RowMenuActions>
    </>
  );
};

const TerritoriesLook = () => {
  const opacity = useGraphVisualStyleStore((state) => state.look.territory.opacity);
  const { setLook } = useGraphVisualStyleStore.getState();
  return (
    <>
      <LookSlider
        label={FILTERS_COPY.territoryOpacity}
        value={opacity}
        {...SCENE_LOOK_LIMITS.territoryOpacity}
        format={formatPercent}
        onChange={(next) => setLook("territory", { opacity: next })}
      />
      <RowMenuActions>
        <RowMenuItem onSelect={() => setLook("territory", { opacity: 1 })}>{FILTERS_COPY.reset}</RowMenuItem>
      </RowMenuActions>
    </>
  );
};

/**
 * A tab's header row (its Show all / Hide all line) and the menu behind it (scene-chrome R19):
 * the "All" looks the Visual Style Panel held. Nodes: every node's size and opacity. Links: every
 * link's colour, width and opacity. Groups: the territories' opacity. Each with its Reset. The
 * look is the Workspace's style, saved with it; a kind's, relation's or Group's own sits on top
 * (its row's menu). A Reset here puts back only what the menu sets (the "All" values) and leaves
 * every row's own look alone.
 */
export const TabLookMenu = ({ part, trigger, className }: { part: LookPart; trigger: ReactNode; className?: string }) => (
  <RowMenu label={PART_LABEL[part]} as="div" trigger={trigger} className={className}>
    <RowMenuHeading name={PART_LABEL[part]} />
    {part === "node" ? <NodesLook /> : part === "link" ? <LinksLook /> : <TerritoriesLook />}
  </RowMenu>
);
