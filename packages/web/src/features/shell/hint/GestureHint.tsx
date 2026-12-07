import { X } from "lucide-react";
import { useState } from "react";

import {
  gestureHintCopy,
  readGestureHintDismissed,
  writeGestureHintDismissed,
} from "./gestureHintModel";

import { useSceneHasNodes } from "@/features/shell/model/useSceneHasNodes";
import { useSceneFit } from "@/features/shell/zones/sceneFit";
import { usePointerCapability } from "@/shared/hooks/usePointerCapability";
import { useSimulationDimensionality } from "@/shared/store";

/**
 * Bottom-left, one line: how to move around the graph. Shown once there is a
 * graph to move around, and gone for good once the viewer dismisses it. Shown in
 * a Scene 48 rem wide and not short (scene-ux §2.3), with the full line from 80
 * rem; tablets get the touch wording.
 */
export const GestureHint = () => {
  const dimensionality = useSimulationDimensionality();
  const pointer = usePointerCapability();
  const hasNodes = useSceneHasNodes();
  const fit = useSceneFit();
  const [dismissed, setDismissed] = useState(readGestureHintDismissed);

  if (dismissed || !hasNodes || !fit.hint) return null;

  const dismiss = () => {
    writeGestureHintDismissed();
    setDismissed(true);
  };

  const copy = gestureHintCopy(dimensionality, pointer);

  return (
    <div
      role="note"
      aria-label={pointer === "coarse" ? "Touch controls" : "Mouse controls"}
      className="pointer-events-auto flex max-w-full items-center gap-1.5 rounded-full border border-white/10 bg-slate-900/80 py-1 pl-3 pr-1 text-xs leading-snug text-slate-300 shadow-lg backdrop-blur-sm"
    >
      <span className="min-w-0">{fit.labels ? copy.full : copy.short}</span>
      <button
        type="button"
        onClick={dismiss}
        aria-label="Dismiss the controls hint"
        className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-slate-400 transition-colors hover:bg-white/10 hover:text-slate-100 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
      >
        <X className="h-3.5 w-3.5" aria-hidden="true" />
      </button>
    </div>
  );
};
