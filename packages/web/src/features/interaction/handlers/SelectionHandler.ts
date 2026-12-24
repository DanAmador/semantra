import type { AllIntents } from "@/features/interaction/intents";
import type { InteractionHandler } from "@/features/interaction/InteractionRegistry";
import { getSelectedNodeIds } from "@/features/interaction/state/selectedIds";
import { useSelectionToolStore } from "@/features/interaction/state/selectionToolStore";

/** A second plain click on the same node this soon is the other half of a double click or tap. */
const DOUBLE_CLICK_MS = 500;

type Modifiers = { shift: boolean; ctrl: boolean; alt: boolean; meta: boolean };

export class SelectionHandler implements InteractionHandler {
  /** The last node a plain click offered to `onPlainNodeClick`, and when. */
  private lastPlainClick: { nodeId: string; at: number } | null = null;

  constructor(
    private getCanInteract: () => boolean,
    private getSelectionActions: () => {
      selectNode: (id: string, mode: "add" | "remove" | "replace") => void;
      selectEdge: (keys: string | Set<string> | string[], mode: "add" | "remove" | "replace") => void;
    },
    /**
     * A plain click or tap on a node, after it is selected: no Shift, Ctrl or ⌘, no armed selection
     * tool and no mode of its own (Explore, the long press, brings one). The Scene opens a hub with it
     * (ticket semantra/supernodes/046).
     */
    private onPlainNodeClick?: (nodeId: string) => void,
    /** A click with keys held, offered first: true when it did something of its own and selects nothing. */
    private onModifiedNodeClick?: (nodeId: string, modifiers: Modifiers) => boolean
  ) {}

  canHandle(intent: AllIntents): boolean {
    return (
      (intent.type === "selectEnd" &&
        intent.target.type === "node" &&
        typeof intent.target.id === "string" &&
        !intent.wasDrag) ||
      intent.type === "selectEdges"
    );
  }

  handle(intent: AllIntents): boolean {
    const canInteract = this.getCanInteract();

    if (!canInteract) return false;

    if (intent.type === "selectEdges") {
      const mode = (intent.mode ?? "replace") as "add" | "remove" | "replace";
      const selectionActions = this.getSelectionActions();
      selectionActions.selectEdge(intent.edgeKeys, mode);
      return true;
    }

    if (intent.type === "selectEnd") {
      const selectionActions = this.getSelectionActions();

      if (intent.target.type === "node" && intent.target.id) {
        const nodeId = intent.target.id;
        if (intent.mode === undefined && this.onModifiedNodeClick?.(nodeId, intent.modifiers)) return true;
        const hasModifier =
          intent.modifiers.shift || intent.modifiers.ctrl || intent.modifiers.meta;

        // Selection-tool toggle: only when the tool is explicitly armed AND the intent
        // carries no modifier-derived mode of its own, so desktop behavior stays
        // byte-identical whenever `tool === "none"`.
        const toolToggleActive =
          intent.mode === undefined &&
          !hasModifier &&
          useSelectionToolStore.getState().tool === "select";

        // Shift, Ctrl or ⌘ collects the selection part by part (a path runs through its parts,
        // `pathFromSelection.ts`), and takes back a node already in it, as the armed tool does.
        const toggle = toolToggleActive || hasModifier;
        const mode = (
          intent.mode ??
          (toggle ? (getSelectedNodeIds().has(nodeId) ? "remove" : "add") : "replace")
        ) as "add" | "remove" | "replace";

        // Path-gesture clicks are intercepted upstream by PathGestureHandler.
        // `selectNode` single-writes the ephemeral store and the durable selection
        // query (routing lives in selectionActions.stampSelectionQuery).
        selectionActions.selectNode(nodeId, mode);
        if (!toggle && intent.mode === undefined) {
          // A double click is two clicks, and the double click owns one open (046): a hub's second
          // click would open the parent Group, whose hub is the same node.
          const last = this.lastPlainClick;
          const second = last !== null && last.nodeId === nodeId && intent.timestamp - last.at <= DOUBLE_CLICK_MS;
          this.lastPlainClick = { nodeId, at: intent.timestamp };
          if (!second) this.onPlainNodeClick?.(nodeId);
        }
        return true;
      }
    }

    return false;
  }
}
