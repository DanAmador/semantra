import { useState, type ReactNode } from "react";
import { useShallow } from "zustand/react/shallow";

import { openPanel } from "@/features/scene/dock/panelCommands";
import type { ForceSpec } from "@/features/scene/graph/simulation/domain/forceEngine/types";
import { getPresetTunableForces, presetForceIds } from "@/features/scene/graph/simulation/domain/presets";
import { useSimulationStore } from "@/features/scene/graph/simulation/state";
import { usePresetTuningStore } from "@/features/scene/graph/simulation/state/presetTuningStore";
import { getForceEditorConfig } from "@/features/scene/panels/modules/Physics/controlsConfig";
import { SimulationPresetForceBody } from "@/features/scene/ui/SimulationPresetForcePopover";
import { useDevModeStore } from "@/shared/config/devMode";
import { useSimulationConfigStore } from "@/shared/store";
import type { PresetTunableForce, SimulationPreset, TunableParam } from "@/shared/types/simulation";
import { Popover, PopoverAnchor, PopoverContent } from "@/shared/ui";
import { Slider } from "@/shared/ui/primitives/slider";

interface PresetTuningPopoverProps {
  presetId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The preset's button in the bottom strip: the popover is anchored to it. */
  children: ReactNode;
}

/**
 * A charge's strength is negative (more push is lower), so its slider runs mirrored: moving it right
 * pushes harder, as "Push apart" says. Every other strength reads the same way as its number.
 */
const mirrored = (min: number) => min < 0;

/**
 * Moves one slider's forces and keeps the value. Only the active preset's forces are live, so a slider of any
 * other preset does nothing: Radix keeps a closing popover mounted for its exit animation, after the active
 * preset has changed, and its sliders must not patch the new preset's forces or write under the old one.
 */
export const moveTunableForce = (presetId: string, entry: PresetTunableForce, param: TunableParam, value: number): boolean => {
  if (useSimulationStore.getState().activePresetId !== presetId) return false;
  const config = useSimulationConfigStore.getState();
  for (const id of entry.forceIds) {
    const spec = config.forceSpecs.find((candidate) => candidate.id === id);
    if (!spec) continue;
    config.patchForceSpec(id, { params: { ...(spec.params as Record<string, unknown>), [param]: value } as typeof spec.params });
  }
  usePresetTuningStore.getState().setStrength(presetId, entry.forceIds, param, value);
  return true;
};

/**
 * The bottom strip's tuning (spec §9, R14): a popover, not a context menu, so Escape closes it over a
 * live Scene. One slider per tunable force that is on; the strengths are kept per browser.
 */
export const PresetTuningPopover = ({ presetId, open, onOpenChange, children }: PresetTuningPopoverProps) => {
  const devMode = useDevModeStore((state) => state.devMode);
  const { preset, activePresetId, resetConfig, saveCurrentAsPreset } = useSimulationStore(
    useShallow((state) => ({
      activePresetId: state.activePresetId,
      preset: state.presetsById[presetId],
      resetConfig: state.resetConfig,
      saveCurrentAsPreset: state.saveCurrentAsPreset,
    })),
  );
  const { forceSpecs, setSelectedForceId } = useSimulationConfigStore(
    useShallow((state) => ({
      forceSpecs: state.forceSpecs,
      setSelectedForceId: state.setSelectedForceId,
    })),
  );
  const [renamed, setRenamed] = useState<string | null>(null);
  const [selectedForceId, setSelected] = useState<string | null>(null);

  const sliders = preset ? tunableSliders(preset, forceSpecs) : [];
  const forceIds = preset ? presetForceIds(preset) : [];

  const move = (entry: PresetTunableForce, param: TunableParam, value: number) =>
    moveTunableForce(presetId, entry, param, value);

  const save = () => {
    const label = (renamed ?? preset?.label ?? "").trim();
    if (!label) return;
    const isCustom = presetId.startsWith("preset:");
    saveCurrentAsPreset({ id: isCustom ? presetId : undefined, label, activate: true });
    onOpenChange(false);
  };

  return (
    // Strengths act on the live forces, which are the active preset's: never open for any other.
    <Popover open={open && activePresetId === presetId} onOpenChange={onOpenChange}>
      <PopoverAnchor asChild>{children}</PopoverAnchor>
      {preset ? (
        <PopoverContent
          side="top"
          align="center"
          sideOffset={8}
          aria-label={`Tune ${preset.label}`}
          className="w-[300px] border-white/10 bg-slate-950/95 p-3 text-slate-100 shadow-2xl backdrop-blur-md"
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => event.stopPropagation()}
          onContextMenu={(event) => {
            // A right-click in here is not the strip's menu.
            event.stopPropagation();
          }}
        >
          <h2 className="mb-2 text-[10px] font-semibold uppercase tracking-[0.24em] text-slate-300">{preset.label}</h2>

          <div className="space-y-3">
            {sliders.map(({ entry, param, min, max, step, value }) => (
              <div key={entry.label} className="space-y-1">
                <div className="text-xs text-slate-300">{entry.label}</div>
                <Slider
                  thumbLabel={entry.label}
                  min={mirrored(min) ? -max : min}
                  max={mirrored(min) ? -min : max}
                  step={step}
                  value={[mirrored(min) ? -value : value]}
                  onValueChange={([next]) => {
                    if (next !== undefined) move(entry, param, mirrored(min) ? -next : next);
                  }}
                />
              </div>
            ))}
            {sliders.length === 0 ? <p className="text-xs text-slate-500">Nothing to tune in this layout.</p> : null}
          </div>

          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              className="rounded-md border border-white/10 px-2 py-1 text-xs text-slate-200 hover:bg-white/10"
              onClick={() => resetConfig()}
            >
              Reset to how it ships
            </button>
            {/* Physics is everyone's Panel (spec R28); only the raw force editor below is dev-only. */}
            <button
              type="button"
              className="rounded-md border border-white/10 px-2 py-1 text-xs text-slate-200 hover:bg-white/10"
              onClick={() => openPanel("physics")}
            >
              Open the Physics Panel
            </button>
          </div>

          {devMode ? (
            <div className="mt-3 border-t border-white/10 pt-2">
              <SimulationPresetForceBody
                presetName={renamed ?? preset.label}
                onPresetNameChange={setRenamed}
                onSave={save}
                forceIds={forceIds}
                selectedForceId={selectedForceId ?? forceIds[0] ?? "link"}
                onSelectForce={(forceId) => {
                  setSelected(forceId);
                  setSelectedForceId(forceId);
                }}
              />
            </div>
          ) : null}
        </PopoverContent>
      ) : null}
    </Popover>
  );
};

/** The sliders a preset shows: tunable forces with at least one force on, and a field to move. */
const tunableSliders = (preset: SimulationPreset, forceSpecs: readonly ForceSpec[]) => {
  const out: Array<{
    entry: PresetTunableForce;
    param: TunableParam;
    min: number;
    max: number;
    step: number;
    value: number;
  }> = [];
  for (const entry of getPresetTunableForces(preset)) {
    const first = entry.forceIds
      .map((id) => forceSpecs.find((spec) => spec.id === id))
      .find((spec) => spec?.enabled);
    if (!first) continue;
    const param = entry.param ?? "strength";
    const field = getForceEditorConfig(first.id)
      ?.groups.flatMap((group) => group.fields)
      .find((candidate) => candidate.key === param);
    if (!field) continue;
    const raw = (first.params as Record<string, unknown>)[param];
    const value = typeof raw === "number" && Number.isFinite(raw) ? raw : field.defaultValue;
    out.push({ entry, param, min: field.min, max: field.max, step: field.step ?? 0.01, value });
  }
  return out;
};
