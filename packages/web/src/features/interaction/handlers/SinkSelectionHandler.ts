import type { AllIntents, SelectEndIntent } from "@/features/interaction/intents";
import type { InteractionHandler } from "@/features/interaction/InteractionRegistry";
import type { SelectedSinkTarget } from "@/features/interaction/state/sinkSelectionStore";

export class SinkSelectionHandler implements InteractionHandler {
  constructor(
    private getCanInteract: () => boolean,
    private getSinkSelectionState: () => { selectedSink: SelectedSinkTarget | null; isEditing: boolean },
    private getSinkSelectionActions: () => {
      selectSink: (target: SelectedSinkTarget | null) => void;
      startEditing: () => void;
      stopEditing: () => void;
    }
  ) {}

  canHandle(intent: AllIntents): boolean {
    return (
      intent.type === "selectEnd" &&
      intent.target.type === "gravitySink" &&
      typeof intent.target.id === "string" &&
      !intent.wasDrag
    );
  }

  handle(intent: AllIntents): boolean {
    if (intent.type !== "selectEnd") return false;

    const canInteract = this.getCanInteract();
    if (!canInteract) return false;

    const sinkSelectionState = this.getSinkSelectionState();
    const sinkSelectionActions = this.getSinkSelectionActions();

    const selectIntent = intent as SelectEndIntent;
    const target = selectIntent.target;

    if (target.type === "gravitySink" && target.id) {
      const current = sinkSelectionState.selectedSink;
      const next = { type: target.type, id: target.id } as const;
      const isSame = current?.type === next.type && current?.id === next.id;
      sinkSelectionActions.selectSink(isSame ? null : next);
      return true;
    }

    return false;
  }
}
