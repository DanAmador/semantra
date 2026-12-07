import { useEffect, useState } from "react";
import { useShallow } from "zustand/react/shallow";

import { ForceSpecsSection } from "./ForceSpecsSection";
import { PresetsSection } from "./PresetsSection";

import type { ForceSpec } from "@/features/scene/graph/simulation/domain/forceEngine/types";
import { useSimulationStore } from "@/features/scene/graph/simulation/state";
import { useSimulationConfigStore } from "@/shared/store";
import { Button, Switch } from "@/shared/ui";

const CompactSwitch = ({
  label,
  checked,
  onCheckedChange,
}: {
  label: string;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
}) => (
  <label className="flex h-9 items-center justify-between gap-2 rounded-lg border border-foreground/10 bg-card/45 px-2.5 text-xs text-muted-foreground">
    <span className="truncate font-medium">{label}</span>
    <Switch checked={checked} onCheckedChange={onCheckedChange} />
  </label>
);


export const Controls = () => {
  const {
    enabled,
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
      <div className="grid grid-cols-2 gap-2">
        <CompactSwitch
          label="Enabled"
          checked={enabled}
          onCheckedChange={setEnabled}
        />

        <CompactSwitch
          label="Gizmos"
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
        forceSpecs={forceSpecs as ForceSpec[]}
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

      <Button
        type="button"
        onClick={resetConfig}
        variant="outline"
        className="w-full rounded-lg border border-foreground/15 bg-foreground/5 px-3 py-2 text-xs font-semibold text-muted-foreground transition hover:bg-foreground/10 hover:border-foreground/20"
        data-panel-interactive="true"
      >
        Reset to Preset
      </Button>
    </div>
  );
};
