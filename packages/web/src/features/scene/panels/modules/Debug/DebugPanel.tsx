import {
  BasePanel,
  panelSpacing,
  type FloatingPanelProps,
} from "@/features/scene/panels/shared";
import { cn } from "@/shared/lib/utils";

export const DebugPanel = ({ panelId: _panelId }: FloatingPanelProps) => {
  return (
    <BasePanel>
      <div className={cn("min-w-0 flex flex-col", panelSpacing.gap)}>
        <p className="text-muted-foreground text-xs px-1">Debug panel is currently empty.</p>
      </div>
    </BasePanel>
  );
};
