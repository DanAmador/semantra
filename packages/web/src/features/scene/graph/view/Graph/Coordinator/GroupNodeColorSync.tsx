import { useEffect, useMemo, type MutableRefObject } from "react";

import type { NodeGeometryApi } from "./types";

import { groupingFlagHolders } from "@/entities/query/command/groupingCommands";
import { paintsNodes } from "@/entities/query/model/grouping";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { renderQueue } from "@/features/scene/canvas/render/renderQueue";
import { useSceneTheme } from "@/features/scene/canvas/useSceneTheme";
import { useActiveGroupings } from "@/features/scene/derivation/groupings/useActiveGroupings";
import {
  buildGroupNodeColors,
  NO_GROUP_NODE_COLORS,
  setGroupNodeColors,
} from "@/features/scene/graph/style/groupNodeColors";
import { territoryThemeHex } from "@/features/scene/graph/view/Graph/Territories/territoryColors";
import { useGroupColorStore } from "@/features/shell/console/groupColors";

/**
 * "Colour nodes": keeps the node colour map the renderer reads (`groupNodeColors.ts`) in step with
 * the Outline Grouping's membership, the colours the territories layer published, and the line's
 * `groupColors` and `paintNodes`, and the scene theme (a Group colour is shifted for the dark
 * canvas as the territory behind the node is, `territoryThemeHex`). The map is rebuilt only when
 * one of those changes; when it differs, node colours are marked dirty and a frame is requested,
 * by the colour-only path (`markNodeColorsDirty`), so matrices and emissive are left alone. Mount it beside `GraphFrameSync`; it renders nothing.
 */
export const GroupNodeColorSync = ({ nodeApiRef }: { nodeApiRef: MutableRefObject<NodeGeometryApi | null> }) => {
  const outline = useActiveGroupings().outline;
  const line = useNamedQueryStore((state) => groupingFlagHolders(state.queries).outline);
  const published = useGroupColorStore((state) => state.published);
  // The territories shift their palette on the dark canvas in the shader; nodes match them.
  const themeName = useSceneTheme().name;

  // The quiet Groups (neutral tone) of the Outline result: built when the result changes.
  const quiet = useMemo(
    () => new Set(outline?.groups.filter((group) => group.tone?.ramp === "neutral").map((group) => group.id)),
    [outline]
  );

  useEffect(() => {
    // The active result follows the line by a tick: wait for the two to agree.
    if (line && outline && outline.queryId !== line.id) return;
    const map =
      line && outline
        ? buildGroupNodeColors({
            membership: outline.membership,
            colors: published?.groupingQueryId === line.id ? published.colorByGroupId : null,
            groupColors: line.producer.groupColors,
            quiet,
            themeHex: (hex) => territoryThemeHex(hex, themeName),
            paints: paintsNodes(line.producer),
          })
        : NO_GROUP_NODE_COLORS;
    if (!setGroupNodeColors(map)) return;
    nodeApiRef.current?.markNodeColorsDirty();
    renderQueue.requestFrame("group-node-colors");
  }, [outline, line, published, quiet, themeName, nodeApiRef]);

  // Nothing outlines this Scene any more: let go of the colours.
  useEffect(() => () => void setGroupNodeColors(NO_GROUP_NODE_COLORS), []);

  return null;
};
