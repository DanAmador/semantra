import { useEffect, useState } from "react";
import { useShallow } from "zustand/react/shallow";

import {
  FORCE_EDITOR_CONFIGS,
  forceFieldHint,
  resolveSliderValue,
} from "./controlsConfig";
import { ForceSpecsSection } from "./ForceSpecsSection";
import { PresetsSection } from "./PresetsSection";
import { CollapsibleControlSection } from "./shared";

import { useSimulationStore } from "@/features/scene/graph/simulation/state";
import { useSimulationConfigStore } from "@/shared/store";
import { Button, SliderField, Switch } from "@/shared/ui";

const CompactSwitch = ({
  label,
  checked,
  onCheckedChange,
}: {
  label: string;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
}) => (
  <label className="flex min-h-9 min-w-0 items-center justify-between gap-2 rounded-lg border border-foreground/10 bg-card/45 px-2.5 py-1.5 text-xs text-muted-foreground">
    <span className="min-w-0 truncate font-medium">{label}</span>
    <Switch checked={checked} onCheckedChange={onCheckedChange} />
  </label>
);

const SIMPLE_SLIDERS = [
  {
    forceId: "collide",
    field: FORCE_EDITOR_CONFIGS.collide.groups[0].fields[0],
    label: "Spacing",
  },
  {
    forceId: "link",
    field: FORCE_EDITOR_CONFIGS.link.groups[0].fields[1],
    label: "Link length",
  },
  {
    forceId: "originAlign",
    field: FORCE_EDITOR_CONFIGS.originAlign.groups[0].fields[0],
    label: "Pull to centre",
  },
] as const;

export const Controls = () => {
  const {
    enabled,
    layoutMode,
    activePresetId,
    presetsById,
    presetIds,
    isDirty,
    setEnabled,
    resetConfig,
    saveCurrentAsPreset,
    deletePreset,
  } = useSimulationStore(
    useShallow((state) => ({
      enabled: state.enabled,
      layoutMode: state.layoutMode,
      activePresetId: state.activePresetId,
      presetsById: state.presetsById,
      presetIds: state.presetIds,
      isDirty: state.getIsDirty(),
      setEnabled: state.setEnabled,
      resetConfig: state.resetConfig,
      saveCurrentAsPreset: state.saveCurrentAsPreset,
      deletePreset: state.deletePreset,
    })),
  );

  const {
    forceSpecs,
    toggleForceSpec,
    patchForceSpec,
    debugForceGizmosEnabled,
    setDebugForceGizmosEnabled,
    forceGizmoEnabledById,
    setForceGizmoEnabled,
    selectedForceId,
    setSelectedForceId,
    semanticExpansionEnabled,
    setSemanticExpansionEnabled,
    semanticExpansionStrength01,
    setSemanticExpansionStrength01,
  } = useSimulationConfigStore(
    useShallow((state) => ({
      forceSpecs: state.forceSpecs,
      toggleForceSpec: state.toggleForceSpec,
      patchForceSpec: state.patchForceSpec,
      debugForceGizmosEnabled: state.debugForceGizmosEnabled,
      setDebugForceGizmosEnabled: state.setDebugForceGizmosEnabled,
      forceGizmoEnabledById: state.forceGizmoEnabledById,
      setForceGizmoEnabled: state.setForceGizmoEnabled,
      selectedForceId: state.selectedForceId,
      setSelectedForceId: state.setSelectedForceId,
      semanticExpansionEnabled: state.semanticExpansionEnabled,
      setSemanticExpansionEnabled: state.setSemanticExpansionEnabled,
      semanticExpansionStrength01: state.semanticExpansionStrength01,
      setSemanticExpansionStrength01: state.setSemanticExpansionStrength01,
    }))
  );

  const activePreset = presetsById[activePresetId];

  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [presetOpen, setPresetOpen] = useState(false);

  const [presetLabelDraft, setPresetLabelDraft] = useState(
    activePreset?.label ?? "",
  );

  useEffect(() => {
    setPresetLabelDraft(activePreset?.label ?? activePresetId);
  }, [
    activePresetId,
    activePreset?.label,
  ]);

  const isBuiltInPreset =
    activePresetId === "cluster" ||
    activePresetId === "radial" ||
    activePresetId === "force" ||
    activePresetId === "draft";
  const canUpdateActivePreset = !isBuiltInPreset;
  const customPresets = presetIds
    .filter((id) => id.startsWith("preset:"))
    .flatMap((id) => {
      const preset = presetsById[id];
      return preset ? [{ id, label: preset.label }] : [];
    });

  const commitPresetSave = (overrides?: {
    id?: string;
    activate?: boolean;
  }) => {
    const label = presetLabelDraft.trim();
    if (!label) return;

    saveCurrentAsPreset({
      id: overrides?.id,
      label,
      activate: overrides?.activate ?? true,
    });
  };

  return (
    <div className="min-w-0 space-y-3">
      <div className="space-y-3 rounded-xl border border-foreground/10 bg-card/60 p-3">
        {SIMPLE_SLIDERS.map(({ forceId, field, label }) => {
          const spec = forceSpecs.find((candidate) => candidate.id === forceId);
          const params = (spec?.params ?? {}) as Record<string, unknown>;
          const value = resolveSliderValue(params[field.key], field.defaultValue);
          return (
            <SliderField
              key={`${forceId}.${field.key}`}
              label={label}
              value={value}
              min={field.min}
              max={field.max}
              step={field.step}
              description={forceFieldHint(forceId, field.key, layoutMode)}
              onValueChange={(next) => {
                if (!spec) return;
                patchForceSpec(spec.id, {
                  params: { ...params, [field.key]: next[0] ?? value } as typeof spec.params,
                });
              }}
            />
          );
        })}
      </div>

      <CollapsibleControlSection
        title="Advanced"
        open={advancedOpen}
        onOpenChange={setAdvancedOpen}
      >
        <div className="flex flex-col gap-2">
          <CompactSwitch
            label="Motion"
            checked={enabled}
            onCheckedChange={setEnabled}
          />

          <CompactSwitch
            label="Force guides"
            checked={debugForceGizmosEnabled}
            onCheckedChange={setDebugForceGizmosEnabled}
          />
        </div>

        <PresetsSection
          summary={{
            label: activePreset?.label ?? activePresetId,
            description: activePreset?.description,
            isDirty,
            open: presetOpen,
          }}
          form={{
            labelDraft: presetLabelDraft,
            canUpdateActivePreset,
            customPresets,
          }}
          actions={{
            onOpenChange: setPresetOpen,
            onLabelChange: setPresetLabelDraft,
            onSaveNewPreset: () => commitPresetSave(),
            onUpdatePreset: () => {
              if (!canUpdateActivePreset) return;
              commitPresetSave({ id: activePresetId, activate: true });
            },
            onDeletePreset: deletePreset,
          }}
        />

        <ForceSpecsSection
          forceSpecs={forceSpecs}
          selectedForceId={selectedForceId}
          setSelectedForceId={setSelectedForceId}
          forceGizmoEnabledById={forceGizmoEnabledById}
          onToggleForceGizmo={(id) => {
            const isEnabled = forceGizmoEnabledById[id] !== false;
            setForceGizmoEnabled(id, !isEnabled);
          }}
          onToggleForceSpec={toggleForceSpec}
          patchForceSpec={patchForceSpec}
          semanticArrangementEnabled={semanticExpansionEnabled}
          semanticArrangementStrength01={semanticExpansionStrength01}
          onSemanticArrangementEnabledChange={setSemanticExpansionEnabled}
          onSemanticArrangementStrengthChange={setSemanticExpansionStrength01}
        />
      </CollapsibleControlSection>

      <Button
        type="button"
        onClick={resetConfig}
        variant="outline"
        className="w-full rounded-lg border border-foreground/15 bg-foreground/5 px-3 py-2 text-xs font-semibold text-muted-foreground transition hover:bg-foreground/10 hover:border-foreground/20"
        data-panel-interactive="true"
      >
        Reset to preset
      </Button>
    </div>
  );
};
