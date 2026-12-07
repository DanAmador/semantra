import type { ContextMenuIntent } from "@/features/interaction/intents";

export interface ContextMenuProviderSpec {
  id: string;
  priority: number;
  canOpen: (intent: ContextMenuIntent) => boolean;
  open: (intent: ContextMenuIntent) => void;
}
