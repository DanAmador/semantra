import { ForceParamsEditor } from "./ForceParamsEditor";
import { ActionChipButton, ActionRow } from "./shared";

import type { ForceSpec } from "@/features/scene/graph/simulation/domain/forceEngine/types";
import { sinkNames } from "@/shared/lib/sinkNames";
import { cn } from "@/shared/lib/utils";

const FORCE_LABELS: Record<string, string> = {
  link: "Link",
  charge: "Charge",
  collide: "Collide",
  radial: "Radial",
  originAlign: "Origin Align",
  gravitySinks: "Gravity Field",
  x: "Axis X",
  y: "Axis Y",
  z: "Axis Z",
};

export const getForceLabel = (forceId: string) =>
  forceId === "semanticSinks" ? sinkNames().force : (FORCE_LABELS[forceId] ?? forceId);

export const ForceControlSurface = ({
  spec,
  forceGizmoEnabled = true,
  onToggleForceGizmo,
  onToggleForceSpec,
  patchForceSpec,
  dense = false,
  className,
}: {
  spec: ForceSpec;
  forceGizmoEnabled?: boolean;
  onToggleForceGizmo?: (id: string) => void;
  onToggleForceSpec: (id: string) => void;
  patchForceSpec: (
    id: string,
    patch: Partial<Pick<ForceSpec, "enabled" | "priority" | "params">>,
  ) => void;
  dense?: boolean;
  className?: string;
}) => (
  <div
    className={cn(
      "rounded-lg border border-foreground/10 bg-card/45",
      dense ? "p-2" : "p-2.5",
      className,
    )}
    data-panel-interactive="true"
    onPointerDown={(event) => event.stopPropagation()}
    onPointerUp={(event) => event.stopPropagation()}
    onClick={(event) => event.stopPropagation()}
  >
    <div className="mb-2 flex min-w-0 items-center justify-between gap-2">
      <div className="flex min-w-0 items-center gap-2">
        <span
          className={cn(
            "size-2 shrink-0 rounded-full",
            spec.enabled ? "bg-emerald-400 shadow-[0_0_10px_rgba(52,211,153,0.6)]" : "bg-foreground/10",
          )}
        />
        <div className="min-w-0">
          <div className="truncate text-xs font-semibold text-foreground">
            {getForceLabel(spec.id)}
          </div>
          <div className="truncate font-mono text-2xs text-muted-foreground">{spec.type}</div>
        </div>
      </div>

      <ActionRow className="shrink-0 gap-1">
        {onToggleForceGizmo ? (
          <ActionChipButton
            type="button"
            active={forceGizmoEnabled}
            tone="accent"
            onClick={() => onToggleForceGizmo(spec.id)}
          >
            Gizmo
          </ActionChipButton>
        ) : null}
        <ActionChipButton
          type="button"
          active={spec.enabled}
          tone="success"
          onClick={() => onToggleForceSpec(spec.id)}
        >
          {spec.enabled ? "On" : "Off"}
        </ActionChipButton>
      </ActionRow>
    </div>

    <ForceParamsEditor spec={spec} patchForceSpec={patchForceSpec} chrome={false} />
  </div>
);
