import type { ContextMenuIntent } from "@/features/interaction/intents";
import type { ContextMenuProviderSpec } from "@/features/interaction/menus/types";

interface RegisteredProvider extends ContextMenuProviderSpec {
  order: number;
}

const providers = new Map<string, RegisteredProvider>();
let orderCounter = 0;

export const registerContextMenuProvider = (
  spec: ContextMenuProviderSpec
): (() => void) => {
  const existing = providers.get(spec.id);
  const order = existing?.order ?? orderCounter++;
  providers.set(spec.id, { ...spec, order });
  return () => {
    providers.delete(spec.id);
  };
};

export const resolveContextMenuProvider = (
  intent: ContextMenuIntent
): ContextMenuProviderSpec | null => {
  const candidates = Array.from(providers.values())
    .filter((provider) => provider.canOpen(intent))
    .sort((a, b) => {
      if (a.priority !== b.priority) {
        return b.priority - a.priority;
      }
      return a.order - b.order;
    });

  return candidates.length > 0 ? candidates[0] : null;
};
