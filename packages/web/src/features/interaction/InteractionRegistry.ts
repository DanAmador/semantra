import type { AllIntents } from "@/features/interaction/intents";

/** Handlers decide if they can process an intent, then perform the state updates. */
export interface InteractionHandler {
  /** Whether this handler can process the given intent, for routing. */
  canHandle(intent: AllIntents): boolean;

  /** Processes the intent; returns true if consumed (stops later handlers). */
  handle(intent: AllIntents): boolean;
}
