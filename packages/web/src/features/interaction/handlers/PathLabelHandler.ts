import type { PathLabelController } from "@/features/interaction/domains/pathLabelController";
import type { AllIntents } from "@/features/interaction/intents";
import type { InteractionHandler } from "@/features/interaction/InteractionRegistry";


export class PathLabelHandler implements InteractionHandler {
  constructor(private controller: PathLabelController) {}

  canHandle(intent: AllIntents): boolean {
    return intent.type === "pathLabelShow" || intent.type === "pathLabelHide";
  }

  handle(intent: AllIntents): boolean {
    if (intent.type === "pathLabelShow") {
      this.activatePathLabels();
      return true;
    }

    if (intent.type === "pathLabelHide") {
      this.deactivatePathLabels();
      return true;
    }

    return false;
  }

  private activatePathLabels(): void {
    this.controller.activatePathLabels();
  }

  private deactivatePathLabels(): void {
    this.controller.deactivatePathLabels();
  }
}
