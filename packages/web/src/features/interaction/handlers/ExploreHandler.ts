import { exploreNode } from "@/features/interaction/handlers/shared/exploreNode";
import type { AllIntents } from "@/features/interaction/intents";
import type { InteractionHandler } from "@/features/interaction/InteractionRegistry";

/**
 * Handles the `explore` intent from the touch long-press "release in place" branch;
 * does exactly what the context menu's "Explore" item does via the shared `exploreNode`
 * helper. Only claims `explore` intents on a node target.
 */
export class ExploreHandler implements InteractionHandler {
  canHandle(intent: AllIntents): boolean {
    return (
      intent.type === "explore" &&
      intent.target.type === "node" &&
      typeof intent.target.id === "string"
    );
  }

  handle(intent: AllIntents): boolean {
    if (intent.type !== "explore" || intent.target.type !== "node" || !intent.target.id) {
      return false;
    }
    exploreNode(intent.target.id);
    return true;
  }
}
