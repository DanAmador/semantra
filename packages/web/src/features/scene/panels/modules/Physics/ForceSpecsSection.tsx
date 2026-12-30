import {
  ForceControlSurface,
  getForceLabel,
} from "./ForceControlSurface";
import { Subsection } from "./shared";

import type { ForceSpec } from "@/features/scene/graph/simulation/domain/forceEngine/types";
import { cn } from "@/shared/lib/utils";

export const ForceSpecsSection = ({
  forceSpecs,
  selectedForceId,
  setSelectedForceId,
  forceGizmoEnabledById,
  onToggleForceGizmo,
  onToggleForceSpec,
  patchForceSpec,
  semanticArrangementEnabled,
  semanticArrangementStrength01,
  onSemanticArrangementEnabledChange,
  onSemanticArrangementStrengthChange,
}: {
  forceSpecs: ForceSpec[];
  selectedForceId: string | null;
  setSelectedForceId: (id: string | null) => void;
  forceGizmoEnabledById: Record<string, boolean | undefined>;
  onToggleForceGizmo: (id: string) => void;
  onToggleForceSpec: (id: string) => void;
  patchForceSpec: (
    id: string,
    patch: Partial<Pick<ForceSpec, "enabled" | "priority" | "params">>,
  ) => void;
  semanticArrangementEnabled: boolean;
  semanticArrangementStrength01: number;
  onSemanticArrangementEnabledChange: (enabled: boolean) => void;
  onSemanticArrangementStrengthChange: (strength01: number) => void;
}) => {
  // Charge remains an engine capability, but semantic layout is the normal
  // product-facing organizing force. Keep raw many-body repulsion out of the
  // everyday controls so it cannot silently fight expansion meaning.
  const editableSpecs = forceSpecs.filter((spec) => !spec.type.startsWith("meta/") && spec.id !== "charge");
  const selectedSemanticArrangement = selectedForceId === "charge" || selectedForceId === "semanticArrangement";
  const selectedSpec =
    editableSpecs.find((spec) => spec.id === selectedForceId) ?? editableSpecs[0];
  const currentSelectedId = selectedSemanticArrangement ? "semanticArrangement" : selectedSpec?.id ?? "semanticArrangement";

  return (
    <Subsection title="Forces" contentClassName="flex flex-col gap-2 pt-2">
      <div className="flex flex-col gap-2">
        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            onClick={() => setSelectedForceId("semanticArrangement")}
            className={cn(
              "flex h-auto min-h-8 min-w-0 items-center gap-1.5 whitespace-normal rounded-md border px-2 py-1 text-left text-xs leading-tight transition",
              currentSelectedId === "semanticArrangement"
                ? "border-primary/60 bg-primary/10 text-foreground"
                : "border-foreground/10 bg-card/40 text-muted-foreground hover:border-foreground/20 hover:text-foreground",
            )}
            data-panel-interactive="true"
          >
            <span className={cn("size-1.5 shrink-0 rounded-full", semanticArrangementEnabled ? "bg-emerald-400" : "bg-foreground/10")} />
            <span className="min-w-0 flex-1 break-words">Smart arrange</span>
          </button>
          {editableSpecs.map((spec) => {
            const isSelected = spec.id === currentSelectedId;
            return (
              <button
                key={spec.id}
                type="button"
                onClick={() => setSelectedForceId(spec.id)}
                className={cn(
                  "flex h-auto min-h-8 min-w-0 items-center gap-1.5 whitespace-normal rounded-md border px-2 py-1 text-left text-xs leading-tight transition",
                  isSelected
                    ? "border-primary/60 bg-primary/10 text-foreground"
                    : "border-foreground/10 bg-card/40 text-muted-foreground hover:border-foreground/20 hover:text-foreground",
                )}
                data-panel-interactive="true"
              >
                <span
                  className={cn(
                    "size-1.5 shrink-0 rounded-full",
                    spec.enabled ? "bg-emerald-400" : "bg-foreground/10",
                  )}
                />
                <span className="min-w-0 flex-1 break-words">{getForceLabel(spec.id)}</span>
              </button>
            );
          })}
        </div>

        {currentSelectedId === "semanticArrangement" ? (
          <div className="rounded-lg border border-primary/25 bg-primary/5 p-2.5" data-panel-interactive="true">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="text-xs font-semibold text-foreground">Smart arrange</div>
                <div className="text-2xs text-muted-foreground">Gently places new items near related ones before letting the layout settle.</div>
              </div>
              <button type="button" onClick={() => onSemanticArrangementEnabledChange(!semanticArrangementEnabled)} className="shrink-0 rounded-md border border-primary/40 px-2 py-1 text-2xs text-primary">
                {semanticArrangementEnabled ? "On" : "Off"}
              </button>
            </div>
            <label className="mt-2 flex items-center gap-2 text-2xs text-muted-foreground">
              <span className="shrink-0">Strength</span>
              <input aria-label="Smart arrange strength" className="min-w-0 flex-1 accent-primary" type="range" min="0.1" max="0.75" step="0.01" value={semanticArrangementStrength01} onChange={(event) => onSemanticArrangementStrengthChange(Number(event.target.value))} />
            </label>
          </div>
        ) : selectedSpec ? (
          <ForceControlSurface
            spec={selectedSpec}
            forceGizmoEnabled={forceGizmoEnabledById[selectedSpec.id] !== false}
            onToggleForceGizmo={onToggleForceGizmo}
            onToggleForceSpec={onToggleForceSpec}
            patchForceSpec={patchForceSpec}
          />
        ) : null}
      </div>
    </Subsection>
  );
};
