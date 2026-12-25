import { PanelRow, type PanelRowDensity } from "./PanelRow";
import { usePanelsMenu } from "./usePanelsMenu";

import { useSelectedNodeIds } from "@/features/interaction/state/selectedIds";
import { INSPECTOR_PANEL_ID } from "@/features/shell/inspector/openInspector";

/**
 * The offered Panels as rows (spec R28: the ones everyone sees, and the ones Developer tools adds),
 * for every Panel picker. The Inspector's row is disabled while there is nothing to inspect.
 * `onToggled` runs after a row's toggle (a phone's picker closes itself).
 */
export const PanelList = ({
  label,
  density,
  onToggled,
}: {
  label: string;
  density: PanelRowDensity;
  onToggled?: () => void;
}) => {
  const { panels, isOpen, toggle } = usePanelsMenu();
  const nothingSelected = useSelectedNodeIds().size === 0;

  return (
    <ul aria-label={label} className="flex flex-col gap-0.5">
      {panels.map((panel) => {
        const open = isOpen(panel.id);
        const unavailable = panel.id === INSPECTOR_PANEL_ID && !open && nothingSelected;
        return (
          <PanelRow
            key={panel.id}
            label={panel.label}
            hint={panel.description}
            unavailable={unavailable ? "Select a node to inspect it" : undefined}
            checked={open}
            density={density}
            onToggle={() => {
              toggle(panel.id);
              onToggled?.();
            }}
          />
        );
      })}
    </ul>
  );
};
