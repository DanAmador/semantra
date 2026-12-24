import { useGraphStore } from "@/entities/brain/store";
import { useCommandPaletteStore } from "@/features/command-palette/commandPaletteStore";
import type { AllIntents } from "@/features/interaction/intents";
import type { InteractionHandler } from "@/features/interaction/InteractionRegistry";
import { isPathEndFieldUp } from "@/features/interaction/lib/pathEndWait";
import { createPathFromParts, finishPathAt } from "@/features/interaction/lib/pathFromSelection";
import { useInteractivePathStore } from "@/features/interaction/state/interactivePathStore";
import { selectNode } from "@/features/interaction/state/selectionActions";
import type { SelectionPart } from "@/features/interaction/state/selectionParts";
import { useTerritoryHoverStore } from "@/features/scene/graph/view/Graph/Territories/territoryHoverStore";

/**
 * Owns the whole interactive "draw a path" step (#239). Registered first so, while active, it
 * intercepts intents before `SelectionHandler`: node click commits the path, territory release
 * commits path to Group, background click opens the path composer pre-filled (in Obsidian it keeps waiting: the
 * end field is up), re-clicking start cancels.
 */
export class PathGestureHandler implements InteractionHandler {
  constructor(private getCanInteract: () => boolean) {}

  canHandle(intent: AllIntents): boolean {
    if (!useInteractivePathStore.getState().isActive) return false;
    if (intent.type === "clear") return true;
    if (intent.type === "contextMenu") return true;
    return (
      intent.type === "selectEnd" &&
      intent.target.type === "node" &&
      typeof intent.target.id === "string"
    );
  }

  handle(intent: AllIntents): boolean {
    const { isActive, startNodeId, activate, deactivate } = useInteractivePathStore.getState();
    if (!isActive) return false;
    if (!this.getCanInteract()) return false;

    // Started from toolbar with nothing selected: first node pick sets startNodeId
    if (!startNodeId) {
      if (intent.type === "clear" || intent.type === "contextMenu") {
        deactivate();
        return true;
      }
      if (intent.type === "selectEnd" && intent.target.type === "node" && intent.target.id) {
        selectNode(intent.target.id, "replace");
        activate(intent.target.id);
        return true;
      }
      return false;
    }

    // Escape key press (keyboard-sourced clear) cancels quietly.
    // Background click / territory drop:
    if (intent.type === "clear") {
      if (intent.source === "keyboard") {
        deactivate();
        return true;
      }

      const territoryGroup = useTerritoryHoverStore.getState().hover?.group;
      if (territoryGroup) {
        const brain = useGraphStore.getState().brain;
        const groupPart: SelectionPart = {
          kind: "group",
          label: territoryGroup.name,
          nodeIds: territoryGroup.memberIds,
          ...(territoryGroup.groupingQueryId !== undefined && territoryGroup.groupId !== undefined
            ? { groupingQueryId: territoryGroup.groupingQueryId, groupId: territoryGroup.groupId }
            : {}),
        };
        createPathFromParts(brain, [
          { kind: "node", nodeIds: [startNodeId] },
          groupPart,
        ]);
        deactivate();
        return true;
      }

      // In Obsidian the end is typed in the field already up: empty space leaves the path waiting.
      if (isPathEndFieldUp()) return true;

      const startLabel = String(
        useGraphStore.getState().brain.graph.getNodeAttribute(startNodeId, "label") ?? startNodeId,
      );
      useCommandPaletteStore.getState().open({
        mode: "path",
        pathSeed: [{ id: startNodeId, label: startLabel }, ""],
      });
      deactivate();
      return true;
    }

    // Right-click (contextMenu intent) cancels quietly.
    if (intent.type === "contextMenu") {
      deactivate();
      return true;
    }

    if (intent.type !== "selectEnd" || intent.target.type !== "node" || !intent.target.id) {
      return false;
    }

    const targetNodeId = intent.target.id;

    // Clicking the start node again cancels the gesture.
    if (targetNodeId === startNodeId) {
      deactivate();
      return true;
    }

    finishPathAt(useGraphStore.getState().brain, targetNodeId);

    return true;
  }
}
