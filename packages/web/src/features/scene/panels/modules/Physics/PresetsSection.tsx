import {
  ActionRow,
  CollapsibleControlSection,
  PresetSummary,
  Subsection,
} from "./shared";

import { cn } from "@/shared/lib/utils";
import {
  DangerAction,
  EditableListCard,
  PanelSection,
  TextField,
  Button } from "@/shared/ui";


interface PresetSummaryModel {
  label: string;
  description?: string;
  isDirty: boolean;
  open: boolean;
}

interface PresetFormModel {
  labelDraft: string;
  canUpdateActivePreset: boolean;
  customPresets: Array<{ id: string; label: string }>;
}

interface PresetFormActions {
  onOpenChange: (open: boolean) => void;
  onLabelChange: (value: string) => void;
  onSaveNewPreset: () => void;
  onUpdatePreset: () => void;
  onDeletePreset: (id: string) => void;
}

export const PresetsSection = ({
  summary,
  form,
  actions,
}: {
  summary: PresetSummaryModel;
  form: PresetFormModel;
  actions: PresetFormActions;
}) => (
  <>
    <PresetSummary
      label={summary.label}
      description={summary.description}
      isDirty={summary.isDirty}
    />

    <CollapsibleControlSection
      title="Presets"
      open={summary.open}
      onOpenChange={actions.onOpenChange}
      description="Save and manage custom layouts."
    >
      <PanelSection title="Save preset" contentClassName="space-y-3">
        <TextField
          label="Name"
          value={form.labelDraft}
          onChange={actions.onLabelChange}
          placeholder="My preset"
          inputClassName="font-mono text-xs"
        />

        <ActionRow className="flex-wrap pt-1">
          <Button
            type="button"
            variant="outline"
            className="h-auto min-h-8 flex-1 whitespace-normal rounded-lg border border-foreground/15 bg-foreground/5 px-3 py-1.5 text-xs font-semibold text-foreground transition hover:bg-foreground/10"
            onClick={actions.onSaveNewPreset}
            data-panel-interactive="true"
          >
            Save new preset
          </Button>

          <Button
            type="button"
            variant="outline"
            disabled={!form.canUpdateActivePreset}
            className={cn(
              "rounded-lg border px-3 py-2 text-xs font-semibold transition",
              form.canUpdateActivePreset
                ? "border-foreground/15 bg-foreground/5 text-foreground hover:bg-foreground/10"
                : "border-foreground/10 bg-foreground/5 text-muted-foreground cursor-not-allowed",
            )}
            onClick={actions.onUpdatePreset}
            data-panel-interactive="true"
            title={
              form.canUpdateActivePreset
                ? "Overwrite the active custom preset"
                : "Built-in presets cannot be overwritten"
            }
          >
            Update
          </Button>
        </ActionRow>
      </PanelSection>

      {form.customPresets.length > 0 ? (
        <Subsection title="Custom Presets" contentClassName="space-y-1 pt-2">
          {form.customPresets.map((preset) => (
            <EditableListCard
              key={preset.id}
              title={preset.label}
              subtitle={preset.id}
              actions={
                <DangerAction onClick={() => actions.onDeletePreset(preset.id)}>
                  Delete
                </DangerAction>
              }
            />
          ))}
        </Subsection>
      ) : null}
    </CollapsibleControlSection>
  </>
);
