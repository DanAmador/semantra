import { useShallow } from "zustand/react/shallow";

import {
  ForceControlSurface,
  getForceLabel,
} from "@/features/scene/panels/modules/Physics/ForceControlSurface";
import { cn } from "@/shared/lib/utils";
import { useSimulationConfigStore } from "@/shared/store";
import {
  ContextMenuSeparator,
  PopoverContent,
} from "@/shared/ui";

interface SimulationPresetForcePopoverProps {
  /** Preset-name input (Enter saves). */
  presetName: string;
  onPresetNameChange: (value: string) => void;
  onSave: () => void;
  /** The force chips shown for the active preset, and which one is selected. */
  forceIds: string[];
  selectedForceId: string;
  onSelectForce: (forceId: string) => void;
}

/**
 * The dev force editor: rename input, the selected force's `ForceControlSurface`, and a chip grid.
 * Shared by the left-click popover (`SimulationPresetForcePopover`) and the tuning popover's dev section.
 */
export const SimulationPresetForceBody = ({
  presetName,
  onPresetNameChange,
  onSave,
  forceIds,
  selectedForceId,
  onSelectForce,
}: SimulationPresetForcePopoverProps) => {
  const {
    forceSpecs,
    toggleForceSpec,
    patchForceSpec,
    forceGizmoEnabledById,
    setForceGizmoEnabled,
  } = useSimulationConfigStore(
    useShallow((state) => ({
      forceSpecs: state.forceSpecs,
      toggleForceSpec: state.toggleForceSpec,
      patchForceSpec: state.patchForceSpec,
      forceGizmoEnabledById: state.forceGizmoEnabledById,
      setForceGizmoEnabled: state.setForceGizmoEnabled,
    })),
  );

  const selectedSpec =
    forceSpecs.find((spec) => spec.id === selectedForceId) ??
    forceSpecs.find((spec) => spec.id === forceIds[0]);

  return (
    <>
      <input
        type="text"
        placeholder="Preset Name (Press Enter to save)"
        value={presetName}
        onChange={(e) => onPresetNameChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            onSave();
          }
        }}
        className="w-full bg-transparent px-1 py-1 text-[10px] font-semibold uppercase tracking-[0.24em] text-slate-300 placeholder:text-slate-500 focus:text-white focus:outline-none focus:ring-0"
      />
      <ContextMenuSeparator className="mb-2 bg-white/10" />

      {selectedSpec ? (
        <div className="max-h-[440px] overflow-y-auto pr-1">
          <ForceControlSurface
            spec={selectedSpec}
            dense
            forceGizmoEnabled={forceGizmoEnabledById[selectedSpec.id] !== false}
            onToggleForceGizmo={(forceId) => {
              const isEnabled = forceGizmoEnabledById[forceId] !== false;
              setForceGizmoEnabled(forceId, !isEnabled);
            }}
            onToggleForceSpec={toggleForceSpec}
            patchForceSpec={patchForceSpec}
          />
        </div>
      ) : null}

      {selectedSpec && <ContextMenuSeparator className="my-2 bg-white/10" />}

      <div className="grid grid-cols-3 gap-1">
        {forceIds.map((forceId) => {
          const spec = forceSpecs.find((candidate) => candidate.id === forceId);
          return (
            <button
              key={forceId}
              type="button"
              title="Click to select parameters, Double-click to toggle"
              className={cn(
                "flex h-7 min-w-0 items-center gap-1 rounded-md border px-1.5 text-left text-[10px] transition",
                selectedForceId === forceId
                  ? "border-primary/60 bg-primary/10 text-slate-100"
                  : "border-white/10 bg-slate-950/40 text-slate-400 hover:border-white/20 hover:text-slate-200",
              )}
              onClick={() => {
                onSelectForce(forceId);
              }}
              onDoubleClick={() => {
                toggleForceSpec(forceId);
              }}
            >
              <span
                className={cn(
                  "size-1.5 shrink-0 rounded-full",
                  spec?.enabled ? "bg-emerald-400" : "bg-slate-700",
                )}
              />
              <span className="min-w-0 flex-1 truncate">
                {getForceLabel(forceId)}
              </span>
            </button>
          );
        })}
      </div>
    </>
  );
};

/**
 * Active-preset force-editing popover from `SimulationModeSwitcher`. Stops propagation so
 * clicks don't reach the enclosing `ContextMenuTrigger`.
 */
export const SimulationPresetForcePopover = (props: SimulationPresetForcePopoverProps) => (
  <PopoverContent
    side="top"
    align="center"
    sideOffset={8}
    className="w-[360px] border-white/10 bg-slate-950/95 p-2 text-slate-100 shadow-2xl backdrop-blur-md"
    onPointerDown={(event) => event.stopPropagation()}
    onClick={(event) => event.stopPropagation()}
  >
    <SimulationPresetForceBody {...props} />
  </PopoverContent>
);
