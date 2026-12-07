import type { GraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import type { AllIntents } from "@/features/interaction/intents";
import type { InteractionHandler } from "@/features/interaction/InteractionRegistry";
import { selectGroup, type SelectableGroup } from "@/features/interaction/lib/selectGroup";

/**
 * A click on the canvas inside a Group's territory selects the Group's members (Shift, Ctrl or
 * ⌘ adds it as the next part), instead of clearing the selection. It never folds the Group: the
 * background is also the fit-graph double click and the clear-selection click, so only the Group's
 * name label and its legend row shut it (ticket semantra/supernodes/046). Registered ahead of
 * `SelectionClearHandler`; outside a territory, or on a second plain click in the same one, it
 * declines and the click clears as before.
 */
export class GroupSelectHandler implements InteractionHandler {
  constructor(
    private deps: {
      /** The Group under the cursor in the Scene, if any. */
      pointedGroup: () => SelectableGroup | null;
      getBrain: () => GraphologyBrain;
    },
  ) {}

  canHandle(intent: AllIntents): boolean {
    return (
      intent.type === "clear" &&
      intent.source === "pointer" &&
      intent.target.type === "canvas" &&
      this.deps.pointedGroup() !== null
    );
  }

  handle(intent: AllIntents): boolean {
    if (intent.type !== "clear") return false;
    const group = this.deps.pointedGroup();
    if (!group) return false;
    const collect = intent.modifiers.shift || intent.modifiers.ctrl || intent.modifiers.meta;
    return selectGroup(this.deps.getBrain(), group, { collect });
  }
}
