import type { ReactNode } from "react";

import { ColourChoices } from "./ColourChoices";
import { FILTERS_COPY } from "./filtersCopy";
import { formatPercent, formatTimes, LookSlider } from "./LookSlider";
import { RowMenu, RowMenuActions, RowMenuHeading, RowMenuItem } from "./RowMenu";

import { SCENE_NODE_TYPE_PALETTE } from "@/features/scene/canvas/sceneTheme";
import { useGraphVisualStyleStore } from "@/features/scene/graph/style/graphVisualStyleStore";
import { SCENE_LOOK_LIMITS } from "@/features/scene/graph/style/sceneLook";

/**
 * A node kind's row and its menu (scene-chrome R18): hide or show it, show only it, and what the
 * Visual Style Panel set for it: its colour (which wins over its Dataset's), size and opacity,
 * and a Reset once it has a look of its own.
 */
export const KindRowMenu = ({
  kind,
  count,
  active,
  color,
  trigger,
  className,
  onToggle,
  onShowOnly,
}: {
  kind: string;
  count: number;
  /** Shown in the Scene (not hidden by the Filters). */
  active: boolean;
  /** The colour the Scene draws it in now. */
  color: string;
  trigger: ReactNode;
  className?: string;
  onToggle: () => void;
  onShowOnly: () => void;
}) => {
  const own = useGraphVisualStyleStore((state) => state.look.node.kinds[kind]);
  const { setKindLook } = useGraphVisualStyleStore.getState();
  return (
    <RowMenu label={kind} trigger={trigger} className={className}>
      <RowMenuHeading name={kind} count={count} />
      <RowMenuActions>
        <RowMenuItem onSelect={onToggle}>{active ? FILTERS_COPY.hide(kind) : FILTERS_COPY.show(kind)}</RowMenuItem>
        <RowMenuItem onSelect={onShowOnly}>{FILTERS_COPY.showOnly(kind)}</RowMenuItem>
      </RowMenuActions>
      <ColourChoices
        label={kind}
        colours={SCENE_NODE_TYPE_PALETTE}
        color={color}
        changed={own?.color !== undefined}
        placeholder="Dataset's"
        onPick={(picked) => setKindLook(kind, { color: picked })}
        onReset={() => setKindLook(kind, { color: undefined })}
      />
      <div className="flex flex-col gap-3 border-t border-white/10 pt-2.5">
        <LookSlider
          label={FILTERS_COPY.size}
          value={own?.size ?? 1}
          {...SCENE_LOOK_LIMITS.nodeSize}
          format={formatTimes}
          onChange={(size) => setKindLook(kind, { size })}
        />
        <LookSlider
          label={FILTERS_COPY.opacity}
          value={own?.opacity ?? 1}
          {...SCENE_LOOK_LIMITS.nodeOpacity}
          format={formatPercent}
          onChange={(opacity) => setKindLook(kind, { opacity })}
        />
      </div>
      {own ? <RowMenuItem onSelect={() => setKindLook(kind, null)}>{FILTERS_COPY.resetKind}</RowMenuItem> : null}
    </RowMenu>
  );
};
