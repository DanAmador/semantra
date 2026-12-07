import { Route, ScanSearch } from "lucide-react";

import { openInspector } from "./openInspector";

import { useGraphStore } from "@/entities/brain/store";
import { canMakePath, partName, runPathFromSelection } from "@/features/interaction/lib/pathFromSelection";
import { useSelectionParts, type SelectionPart } from "@/features/interaction/state/selectionParts";
import { getDisplayLabel, getNodeType } from "@/features/scene/panels/modules/NodeDetails/nodeIdDisplay";
import type { DetailNode } from "@/features/scene/panels/modules/NodeDetails/useInspectedNodeDetails";
import { FloatingHudSurface } from "@/features/scene/panels/shared/FloatingHudSurface";
import { Button } from "@/shared/ui";

/**
 * What selecting a node shows (#86): a compact chip in the right dock with the
 * node's name, kind and link count, and an Inspect button (I). Selection stays
 * lightweight: the full inspector opens only from here, the I key, or
 * right-click → Explore.
 *
 * A selection collected in parts (Shift-clicked nodes, Groups, boxes) lists them in the order
 * they were picked, and its Path button (P) makes the path through them a Query of its own; for
 * one node, the button starts a path from it.
 */
export const SelectionChip = ({ node: activeNode, selectedCount }: { node: DetailNode; selectedCount: number }) => {
  const brain = useGraphStore((state) => state.brain);
  const parts = useSelectionParts();
  const name = getDisplayLabel(activeNode.attributes, activeNode.id);
  const kind = getNodeType(activeNode.attributes);
  const links = activeNode.edges.length;
  const others = selectedCount - 1;
  // The parts line shows once there is more than one node to route through.
  const showParts = parts.length > 1 || parts[0]?.kind === "group";
  const partsText = parts.map((part) => partText(brain, part)).join(" → ");
  const pathTitle = canMakePath(parts)
    ? "Make a path through these, in this order (P)"
    : "Find a path from this node (P). Shift-click nodes or Groups to add them";

  return (
    <FloatingHudSurface
      as="section"
      shape="panel"
      aria-label="Selection"
      className="pointer-events-auto flex w-96 max-w-full items-center gap-2 py-2 pl-3 pr-2"
    >
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium text-foreground" title={name}>
          {name}
          {others > 0 ? <span className="font-normal text-muted-foreground"> and {others} more</span> : null}
        </p>
        {showParts ? (
          <p data-selection-parts="" className="truncate text-xs text-muted-foreground" title={partsText}>
            {partsText}
          </p>
        ) : (
          <p className="truncate text-xs text-muted-foreground">
            {kind ?? "Unknown kind"} · {links} {links === 1 ? "link" : "links"}
          </p>
        )}
      </div>
      <Button
        size="sm"
        variant="ghost"
        onClick={() => runPathFromSelection(brain)}
        aria-label="Path"
        aria-keyshortcuts="P"
        title={pathTitle}
        className="h-7 shrink-0 gap-1.5 rounded-md px-2 text-xs text-foreground hover:bg-foreground/10 hover:text-foreground"
      >
        <Route className="h-3.5 w-3.5" />
        Path
        <kbd className="rounded bg-foreground/10 px-1 font-mono text-2xs text-muted-foreground">P</kbd>
      </Button>
      <Button
        size="sm"
        variant="ghost"
        onClick={openInspector}
        aria-label="Inspect"
        aria-keyshortcuts="I"
        title="Inspect this node (I)"
        className="h-7 shrink-0 gap-1.5 rounded-md px-2 text-xs text-foreground hover:bg-foreground/10 hover:text-foreground"
      >
        <ScanSearch className="h-3.5 w-3.5" />
        Inspect
        <kbd className="rounded bg-foreground/10 px-1 font-mono text-2xs text-muted-foreground">I</kbd>
      </Button>
    </FloatingHudSurface>
  );
};

/** A part as the chip lists it: a Group or box with its count, a node by its name. */
const partText = (brain: Parameters<typeof partName>[0], part: SelectionPart): string =>
  part.nodeIds.length > 1 && part.label ? `${part.label} (${part.nodeIds.length})` : partName(brain, part);
