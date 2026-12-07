import { Controls } from "./Controls";

import {
  BasePanel,
  panelSpacing,
  type FloatingPanelProps,
} from "@/features/scene/panels/shared";
import { cn } from "@/shared/lib/utils";

export const PhysicsPanel = ({ panelId: _panelId }: FloatingPanelProps) => {
  return (
    <BasePanel>
      <div className={cn("min-w-0 flex flex-col", panelSpacing.gap)}>
        <Controls />
      </div>
    </BasePanel>
  );
};
