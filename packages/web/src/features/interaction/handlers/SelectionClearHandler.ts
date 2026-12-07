import type { AllIntents } from "@/features/interaction/intents";
import type { InteractionHandler } from "@/features/interaction/InteractionRegistry";
import { useSelectionToolStore } from "@/features/interaction/state/selectionToolStore";

export class SelectionClearHandler implements InteractionHandler {
  constructor(
    private getSelectionActions: () => {
      clearSelection: (target?: "nodes" | "edges" | "all") => void;
      clearHovered: () => void;
    }
  ) {}

  canHandle(intent: AllIntents): boolean {
    return intent.type === "clear";
  }

  handle(intent: AllIntents): boolean {
    if (intent.type !== "clear") return false;

    const selectionActions = this.getSelectionActions();
    const target = (intent.selectionTarget ?? "all") as "nodes" | "edges" | "all";

    // `clearSelection` also empties the durable selection singleton (single-write).
    selectionActions.clearSelection(target);
    useSelectionToolStore.getState().exitTool(); // Escape/clear also exits the selection tool

    return true;
  }
}
