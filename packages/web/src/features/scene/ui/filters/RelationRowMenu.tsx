import type { ReactNode } from "react";

import { ColourChoices } from "./ColourChoices";
import { FILTERS_COPY } from "./filtersCopy";
import { formatPercent, formatTimes, LookSlider } from "./LookSlider";
import { RowMenu, RowMenuActions, RowMenuHeading, RowMenuItem } from "./RowMenu";

import { SCENE_NODE_TYPE_PALETTE } from "@/features/scene/canvas/sceneTheme";
import { useGraphVisualStyleStore } from "@/features/scene/graph/style/graphVisualStyleStore";
import { SCENE_LOOK_LIMITS } from "@/features/scene/graph/style/sceneLook";

/**
 * A relation's row and its menu (scene-chrome R18): hide or show it, show only it, and its look
 * on top of every link's: colour, width, opacity, and a Reset once it has one.
 */
export const RelationRowMenu = ({
  relation,
  count,
  active,
  trigger,
  className,
  onToggle,
  onShowOnly,
}: {
  relation: string;
  count: number;
  active: boolean;
  trigger: ReactNode;
  className?: string;
  onToggle: () => void;
  onShowOnly: () => void;
}) => {
  const own = useGraphVisualStyleStore((state) => state.look.link.relations[relation]);
  const allColour = useGraphVisualStyleStore((state) => state.look.link.color);
  const { setRelationLook } = useGraphVisualStyleStore.getState();
  return (
    <RowMenu label={relation} trigger={trigger} className={className}>
      <RowMenuHeading name={relation} count={count} />
      <RowMenuActions>
        <RowMenuItem onSelect={onToggle}>{active ? FILTERS_COPY.hide(relation) : FILTERS_COPY.show(relation)}</RowMenuItem>
        <RowMenuItem onSelect={onShowOnly}>{FILTERS_COPY.showOnly(relation)}</RowMenuItem>
      </RowMenuActions>
      <ColourChoices
        label={relation}
        colours={SCENE_NODE_TYPE_PALETTE}
        color={own?.color ?? allColour ?? undefined}
        changed={own?.color !== undefined}
        placeholder="Same as all links"
        onPick={(color) => setRelationLook(relation, { color })}
        onReset={() => setRelationLook(relation, { color: undefined })}
      />
      <div className="flex flex-col gap-3 border-t border-white/10 pt-2.5">
        <LookSlider
          label={FILTERS_COPY.width}
          value={own?.width ?? 1}
          {...SCENE_LOOK_LIMITS.linkWidth}
          format={formatTimes}
          onChange={(width) => setRelationLook(relation, { width })}
        />
        <LookSlider
          label={FILTERS_COPY.opacity}
          value={own?.opacity ?? 1}
          {...SCENE_LOOK_LIMITS.linkOpacity}
          format={formatPercent}
          onChange={(opacity) => setRelationLook(relation, { opacity })}
        />
      </div>
      {own ? (
        <RowMenuItem onSelect={() => setRelationLook(relation, null)}>{FILTERS_COPY.resetRelation}</RowMenuItem>
      ) : null}
    </RowMenu>
  );
};
