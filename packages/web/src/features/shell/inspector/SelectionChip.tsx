import { Route, ScanSearch } from "lucide-react";
import type { MouseEvent } from "react";

import { openInspector } from "./openInspector";

import type { BrainNodeAttributes } from "@/entities/brain/model/graphologyBrain.types";
import { useGraphStore } from "@/entities/brain/store";
import { connectorForNode } from "@/entities/query/lib/connectorRuntime";
import type { NodeContextAction } from "@/entities/query/model/connector";
import { canMakePath, partName, runPathFromSelection } from "@/features/interaction/lib/pathFromSelection";
import { useSelectionParts, type SelectionPart } from "@/features/interaction/state/selectionParts";
import { getDisplayLabel, getNodeType } from "@/features/scene/panels/modules/NodeDetails/nodeIdDisplay";
import type { DetailNode } from "@/features/scene/panels/modules/NodeDetails/useInspectedNodeDetails";
import { FloatingHudSurface } from "@/features/scene/panels/shared/FloatingHudSurface";
import { useSceneFit } from "@/features/shell/zones/sceneFit";
import { cn } from "@/shared/lib/utils";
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
 *
 * A vault's note leads with Open, and has Similar where the build does. In a narrow Scene the name has
 * a row of its own, so it is read whole, over the buttons as plain words.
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

  const [open, similar] = OFFERED.map((id) => noteAction(activeNode, id));
  const fit = useSceneFit();
  const twoRows = !(open ? fit.noteChipRow : fit.chipRow);
  const act = (action: NodeContextAction) => (event: MouseEvent) =>
    action.run({ nodeId: activeNode.id, sourceId: String((activeNode.attributes.properties as Record<string, unknown> | undefined)?.sourceId ?? ""), event: event.nativeEvent });
  const linksText = `${links} ${links === 1 ? "link" : "links"}`;

  return (
    <FloatingHudSurface
      as="section"
      shape="panel"
      aria-label="Selection"
      className={cn(
        "pointer-events-auto flex max-w-full gap-2 py-2 pl-3 pr-2",
        twoRows ? "flex-col" : "items-center",
        open ? "w-[32rem]" : "w-96",
      )}
    >
      <div className="min-w-0 flex-1">
        <p className="flex items-baseline gap-2 text-sm">
          <span className="min-w-0 truncate font-medium text-foreground" title={name}>
            {name}
            {others > 0 ? <span className="font-normal text-muted-foreground"> and {others} more</span> : null}
          </span>
          {twoRows && !showParts ? <span className="shrink-0 text-xs text-muted-foreground">{linksText}</span> : null}
        </p>
        {showParts ? (
          <p data-selection-parts="" className="truncate text-xs text-muted-foreground" title={partsText}>
            {partsText}
          </p>
        ) : twoRows ? null : (
          <p className="truncate text-xs text-muted-foreground">
            {kind ?? "Unknown kind"} · {linksText}
          </p>
        )}
      </div>
      <div className={cn("flex shrink-0 items-center gap-1", twoRows && "-ml-1")}>
        {open ? (
          <Button size="sm" onClick={act(open)} title="Open this note. Cmd or Ctrl click opens a new tab" className={CHIP_BUTTON_SIZE}>
            Open
          </Button>
        ) : null}
        {similar ? (
          <Button size="sm" variant="ghost" onClick={act(similar)} title={similar.title} className={CHIP_BUTTON}>
            Similar
          </Button>
        ) : null}
        <Button
          size="sm"
          variant="ghost"
          onClick={() => runPathFromSelection(brain)}
          aria-label="Path"
          aria-keyshortcuts="P"
          title={pathTitle}
          className={CHIP_BUTTON}
        >
          {twoRows ? null : <Route className="h-3.5 w-3.5" />}
          Path
          {twoRows ? null : <Key>P</Key>}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          onClick={openInspector}
          aria-label="Inspect"
          aria-keyshortcuts="I"
          title="Inspect this node (I)"
          className={CHIP_BUTTON}
        >
          {twoRows ? null : <ScanSearch className="h-3.5 w-3.5" />}
          Inspect
          {twoRows ? null : <Key>I</Key>}
        </Button>
      </div>
    </FloatingHudSurface>
  );
};

/** The host's own actions on a note (`vaultNodeAction.ts`, `similarNotes.ts`): there only where the host can do them. */
const OFFERED = ["vault:open-note", "vault:similar-notes"] as const;
const noteAction = (node: DetailNode, id: (typeof OFFERED)[number]): NodeContextAction | undefined =>
  connectorForNode(useGraphStore.getState().brain, node.id)?.nodeContextActions?.find(
    (action) => action.id === id && (action.appliesTo?.(node.attributes as unknown as BrainNodeAttributes) ?? true),
  );

const CHIP_BUTTON_SIZE = "h-8 shrink-0 gap-1.5 rounded-md px-2.5 text-xs [@media(pointer:coarse)]:h-11";
const CHIP_BUTTON = `${CHIP_BUTTON_SIZE} text-foreground hover:bg-foreground/10 hover:text-foreground`;

const Key = ({ children }: { children: string }) => (
  <kbd className="rounded bg-foreground/10 px-1 font-mono text-2xs text-muted-foreground">{children}</kbd>
);

/** A part as the chip lists it: a Group or box with its count, a node by its name. */
const partText = (brain: Parameters<typeof partName>[0], part: SelectionPart): string =>
  part.nodeIds.length > 1 && part.label ? `${part.label} (${part.nodeIds.length})` : partName(brain, part);
