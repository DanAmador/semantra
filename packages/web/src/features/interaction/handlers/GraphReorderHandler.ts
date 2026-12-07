import type { GraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import type { AllIntents } from "@/features/interaction/intents";
import type { InteractionHandler } from "@/features/interaction/InteractionRegistry";
import { planGraphReorder } from "@/features/interaction/lib/reorderGraph";

export class GraphReorderHandler implements InteractionHandler {
  constructor(
    private readonly getBrain: () => GraphologyBrain,
    private readonly getSelectedIds: () => Set<string>,
  ) {}

  canHandle(intent: AllIntents): boolean {
    return intent.type === "reorder" && intent.target.type === "canvas";
  }

  handle(intent: AllIntents): boolean {
    if (intent.type !== "reorder") return false;
    planGraphReorder(this.getBrain(), this.getSelectedIds());
    return true;
  }
}
