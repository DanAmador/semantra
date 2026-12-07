import type { AllIntents } from "@/features/interaction/intents";
import type { InteractionHandler } from "@/features/interaction/InteractionRegistry";

export class HoverHandler implements InteractionHandler {
  constructor(
    private getCanInteract: () => boolean,
    private getSimulationState: () => { isDragActive: boolean },
    private getSelectionActions: () => {
      setHoveredNode: (id: string | null, mode: "add" | "remove" | "replace") => void;
    },
    private getNodeVisualState: (id: string) => string
  ) {}

  canHandle(intent: AllIntents): boolean {
    return intent.type === "hover" || intent.type === "hoverEnd";
  }

  handle(intent: AllIntents): boolean {
    const pointerSource = intent.pointer?.source;
    const ignoreHover = pointerSource === "touch" || pointerSource === "pen";

    if (intent.type === "hoverEnd") {
      const simulationState = this.getSimulationState();
      if (ignoreHover || simulationState.isDragActive) {
        return true;
      }
      const selectionActions = this.getSelectionActions();
      selectionActions.setHoveredNode(null, "replace");
      return true;
    }

    if (intent.type === "hover") {
      const simulationState = this.getSimulationState();
      const canInteract = this.getCanInteract();
      if (ignoreHover || simulationState.isDragActive || !canInteract) {
        return ignoreHover || simulationState.isDragActive;
      }

      if (intent.target.type === "node" && intent.target.id) {
        const nodeId = intent.target.id;
        const selectionActions = this.getSelectionActions();

        selectionActions.setHoveredNode(nodeId, "replace");
        return true;
      }
    }

    return false;
  }
}

