import { SelectionChip } from "./SelectionChip";
import { useSelectionChipState } from "./selectionChipState";

import { useSceneFit } from "@/features/shell/zones/sceneFit";

/**
 * The selection chip in the band above the bottom row, in a Scene under 48 rem (a phone's, a Thin pane's,
 * scene-ux R5). Wider Scenes show it in `SelectionChipSlot`.
 */
export const PhoneSelectionChip = () => {
  const chip = useSelectionChipState();
  const { chipInDock } = useSceneFit();
  if (chipInDock || !chip.show || !chip.activeNode) return null;
  return (
    <div className="flex w-full justify-center">
      <SelectionChip node={chip.activeNode} selectedCount={chip.selectedCount} />
    </div>
  );
};
