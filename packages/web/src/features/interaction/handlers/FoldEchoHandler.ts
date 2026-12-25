import type { AllIntents } from "@/features/interaction/intents";
import type { InteractionHandler } from "@/features/interaction/InteractionRegistry";
import { isFoldEcho } from "@/features/interaction/lib/foldEcho";

/**
 * Registered first: swallows the second plain click of a double click that collapsed or opened a
 * Group, on a node or on the canvas, so it selects and clears nothing. Keys held make it its own click.
 */
export class FoldEchoHandler implements InteractionHandler {
  canHandle(intent: AllIntents): boolean {
    const click =
      (intent.type === "selectEnd" && intent.mode === undefined && intent.target.type === "node") ||
      (intent.type === "clear" && intent.source === "pointer");
    if (!click) return false;
    const { shift, ctrl, meta } = intent.modifiers;
    return !shift && !ctrl && !meta && isFoldEcho();
  }

  handle(): boolean {
    return true;
  }
}
