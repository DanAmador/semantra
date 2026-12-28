import { create } from "zustand";
import { persist } from "zustand/middleware";

import type { ForceSpec } from "@/features/scene/graph/simulation/domain/forceEngine/types";
import { followStorage, savedJson } from "@/shared/host/hostStorage";
import type { TunableParam } from "@/shared/types/simulation";

export const PRESET_TUNING_STORAGE_KEY = "semantra.presetTuning.v1";

interface KeptStrength {
  param: TunableParam;
  value: number;
}

interface PresetTuningState {
  /** Per preset id, per force id: the parameter and value a person set from the bottom strip. */
  strengths: Record<string, Record<string, KeptStrength>>;
  setStrength: (presetId: string, forceIds: readonly string[], param: TunableParam, value: number) => void;
  resetPreset: (presetId: string) => void;
}

/** Kept per browser, like a person's own presets (spec §9, R14). */
export const usePresetTuningStore = create<PresetTuningState>()(
  persist(
    (set) => ({
      strengths: {},
      setStrength: (presetId, forceIds, param, value) =>
        set((state) => ({
          strengths: {
            ...state.strengths,
            [presetId]: { ...state.strengths[presetId], ...Object.fromEntries(forceIds.map((id) => [id, { param, value }])) },
          },
        })),
      resetPreset: (presetId) =>
        set((state) => {
          const { [presetId]: _dropped, ...strengths } = state.strengths;
          return { strengths };
        }),
    }),
    { name: PRESET_TUNING_STORAGE_KEY, storage: savedJson() },
  ),
);
followStorage(usePresetTuningStore);

/** The preset's resolved specs with the kept strengths on top. Untouched specs keep their identity. */
export const applyKeptStrengths = (presetId: string, specs: ForceSpec[]): ForceSpec[] => {
  const kept = usePresetTuningStore.getState().strengths[presetId];
  if (!kept) return specs;
  return specs.map((spec) => {
    const entry = kept[spec.id];
    if (!entry) return spec;
    return { ...spec, params: { ...(spec.params as Record<string, unknown>), [entry.param]: entry.value } as ForceSpec["params"] };
  });
};
