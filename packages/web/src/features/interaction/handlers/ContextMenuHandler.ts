import type { AllIntents, ContextMenuIntent } from "@/features/interaction/intents";
import type { InteractionHandler } from "@/features/interaction/InteractionRegistry";
import { resolveContextMenuProvider } from "@/features/interaction/menus/contextMenuRegistry";

export class ContextMenuHandler implements InteractionHandler {
  constructor(
    private getCanInteract: () => boolean
  ) {}

  canHandle(intent: AllIntents): boolean {
    return intent.type === "contextMenu";
  }

  handle(intent: AllIntents): boolean {
    if (intent.type !== "contextMenu") return false;

    const canInteract = this.getCanInteract();
    if (!canInteract) return false;

    const contextIntent = intent as ContextMenuIntent;
    const provider = resolveContextMenuProvider(contextIntent);
    if (!provider) return false;
    provider.open(contextIntent);
    return true;
  }
}
