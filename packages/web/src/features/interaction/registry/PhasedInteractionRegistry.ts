import type { AllIntents } from "@/features/interaction/intents";
import type { InteractionHandler } from "@/features/interaction/InteractionRegistry";

export type InteractionPhase = "capture" | "target" | "bubble";
export type ConsumeBehavior = "none" | "soft" | "hard";

export interface InteractionHandlerSpec {
  handler: InteractionHandler;
  phase?: InteractionPhase;
  priority?: number;
  consume?: ConsumeBehavior;
}

interface RegisteredHandler {
  name: string;
  handler: InteractionHandler;
  phase: InteractionPhase;
  priority: number;
  consume: ConsumeBehavior;
  order: number;
}

const PHASE_ORDER: InteractionPhase[] = ["capture", "target", "bubble"];

export class PhasedInteractionRegistry {
  private handlers = new Map<string, RegisteredHandler>();
  private orderCounter = 0;

  register(name: string, handler: InteractionHandler, spec?: Omit<InteractionHandlerSpec, "handler">): void {
    const existing = this.handlers.get(name);
    const order = existing?.order ?? this.orderCounter++;
    const entry: RegisteredHandler = {
      name,
      handler,
      phase: spec?.phase ?? "target",
      priority: spec?.priority ?? 0,
      consume: spec?.consume ?? "hard",
      order,
    };

    this.handlers.set(name, entry);
  }

  unregister(name: string): void {
    this.handlers.delete(name);
  }

  handleIntent(intent: AllIntents): boolean {
    for (const phase of PHASE_ORDER) {
      const phaseHandlers = Array.from(this.handlers.values())
        .filter((entry) => entry.phase === phase)
        .sort((a, b) => {
          if (a.priority !== b.priority) {
            return b.priority - a.priority;
          }
          return a.order - b.order;
        });

      let phaseConsumed = false;

      for (const entry of phaseHandlers) {
        try {
          if (!entry.handler.canHandle(intent)) {
            continue;
          }
          const consumed = entry.handler.handle(intent);
          if (!consumed) {
            continue;
          }

          if (entry.consume === "hard") {
            return true;
          }
          if (entry.consume === "soft") {
            phaseConsumed = true;
            break;
          }
        } catch (error) {
          console.error(
            `[Registry] Error in handler "${entry.name}" for intent "${intent.type}":`,
            error
          );
        }
      }

      if (phaseConsumed) {
        continue;
      }
    }

    return false;
  }

  getHandlerNames(): string[] {
    return Array.from(this.handlers.keys());
  }

  clear(): void {
    this.handlers.clear();
  }
}
