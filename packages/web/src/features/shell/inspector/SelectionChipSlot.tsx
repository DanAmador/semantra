import { SelectionChip } from "./SelectionChip";
import { useSelectionChipState } from "./selectionChipState";

import { useSceneFit } from "@/features/shell/zones/sceneFit";

/**
 * The selection chip beside the Scene's top right (spec R12): a selected node with the Inspector not
 * on screen shows its compact chip, as tall as itself (`self-start`: the zone's chrome wrapper is a
 * stretching row, and a stretched chip would be a click-catching column). Only in a Scene of 48 rem
 * and wider (scene-ux R5); a narrower one, a phone's included, shows it in the band above the bottom row
 * (`PhoneSelectionChip`).
 */
export const SelectionChipSlot = () => {
  const chip = useSelectionChipState();
  const { chipInDock } = useSceneFit();
  if (!chipInDock || !chip.show || !chip.activeNode) return null;
  return (
    <div data-dock-item="selection" className="pointer-events-auto flex max-w-full justify-end self-start">
      <SelectionChip node={chip.activeNode} selectedCount={chip.selectedCount} />
    </div>
  );
};
