import { RotateCcw } from "lucide-react";

import { SegmentedToggle, type SegmentedOption } from "./SegmentedToggle";

import { useLayoutStore } from "@/features/scene/dock/layoutStore";
import {
  chooseLayout,
  LAYOUT_LABELS,
  LAYOUT_NAMES,
  resetActiveLayout,
  type LayoutName,
} from "@/features/scene/dock/namedLayouts";
import { getHost } from "@/shared/host/currentHost";

/**
 * What each Arrangement promises, one word each, shown under its name (ui-audit/228): Explore opens no
 * Panels (the Scene alone), Query opens Scene Queries and Datasets, Inspect the Inspector, Thin folds
 * every Panel into one side.
 */
export const ARRANGEMENT_PROMISE: Record<LayoutName, string> = {
  explore: "Scene",
  query: "Queries",
  inspect: "Inspector",
  thin: "Folded",
};

const OPTIONS: readonly SegmentedOption<LayoutName>[] = LAYOUT_NAMES.map((name) => ({
  value: name,
  ariaLabel: LAYOUT_LABELS[name],
  label: (
    <span className="flex flex-col items-center gap-0.5 leading-none">
      <span>{LAYOUT_LABELS[name]}</span>
      <span aria-hidden="true" className="text-[10px] font-normal text-slate-500">
        {ARRANGEMENT_PROMISE[name]}
      </span>
    </span>
  ),
}));

/**
 * The corner's Arrangement choice (`ArrangementMenu`, spec §7): the Layout on screen, kept per browser, and a way back
 * to how it ships. The checked one is what is on screen, which is the narrow default or the static
 * demo's Explore when nobody chose.
 */
export const LayoutSection = () => {
  const current = useLayoutStore((state) => state.current);
  // A host that asks for a Layout (Obsidian: Thin) offers no choice: it would be forced back on the next start.
  const hostChooses = getHost().preferredLayout !== undefined;
  return (
    <div className="flex flex-col gap-1">
      {hostChooses ? null : (
        <div className="px-2">
          <SegmentedToggle ariaLabel="Arrangement" value={current ?? "explore"} options={OPTIONS} onValueChange={chooseLayout} />
        </div>
      )}
      <button
        type="button"
        onClick={resetActiveLayout}
        title="Put this Arrangement back how it first looked"
        className="flex h-8 w-full touch-manipulation items-center gap-2 rounded-md px-2 text-left text-[13px] text-slate-300 transition-colors hover:bg-white/5 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
      >
        <RotateCcw aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-slate-400" />
        Reset this arrangement
      </button>
    </div>
  );
};
