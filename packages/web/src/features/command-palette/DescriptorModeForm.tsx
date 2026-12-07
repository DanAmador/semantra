import { ArrowLeft, Play } from "lucide-react";
import { useState } from "react";

import type { QueryCommand } from "@/entities/query/command/queryCommand";
import type { EditableAction } from "@/entities/query/model/derivedQuery";
import {
  DEFAULT_COMPOSER_INPUTS,
  type ComposerDescriptor,
  type ComposerFieldKind,
  type ComposerInputs,
} from "@/features/scene/query-explorer/composer/composerRegistry";
import { EFFECT_LABEL } from "@/features/scene/query-explorer/queryOptions";
import { cn } from "@/shared/lib/utils";

export interface DescriptorModeFormProps {
  sourceId: string;
  descriptor: ComposerDescriptor;
  /** Dispatch the built command through the shared runner (parent-owned). */
  onCommit: (command: QueryCommand) => void;
  /** Leave the descriptor mode, returning to the free-text palette. */
  onExit: () => void;
  onClose?: () => void;
}

const fieldInputClass =
  "min-w-0 flex-1 rounded-md border border-slate-800 bg-slate-900/60 px-2 py-1.5 font-mono text-sm text-slate-100 placeholder:text-slate-600 focus:border-violet-500/40 focus:outline-none";

/**
 * Renders a `ComposerDescriptor`: fields-based descriptors map each `ComposerFieldKind` to a control over local `ComposerInputs`, and on run hand the built `QueryCommand` to `onCommit` (the shared runner). Slot-based descriptors (path/neighbor) delegate to `renderSlots` instead.
 */
export const DescriptorModeForm = ({
  sourceId,
  descriptor,
  onCommit,
  onExit,
  onClose,
}: DescriptorModeFormProps) => {
  const [inputs, setInputs] = useState<ComposerInputs>(() => ({
    ...DEFAULT_COMPOSER_INPUTS,
  }));

  // Slot-based modes render their own piecewise builder via the shared kit.
  if (descriptor.slots && descriptor.renderSlots) {
    return <>{descriptor.renderSlots({ sourceId, onExit, onClose })}</>;
  }

  const update = (patch: Partial<ComposerInputs>) =>
    setInputs((prev) => ({ ...prev, ...patch }));

  const ready = descriptor.isReady(inputs);

  const commit = () => {
    if (!ready) return;
    onCommit(descriptor.build(inputs));
  };

  const renderField = (field: ComposerFieldKind) => {
    switch (field) {
      case "kind":
        return (
          <label key={field} className="flex flex-col gap-1">
            <span className="font-mono text-[10px] uppercase tracking-wide text-slate-500">
              Kind
            </span>
            <input
              aria-label="Kind"
              value={inputs.kind}
              onChange={(e) => update({ kind: e.target.value })}
              placeholder="e.g. Person"
              className={fieldInputClass}
            />
          </label>
        );
      case "effect":
        return (
          <label key={field} className="flex flex-col gap-1">
            <span className="font-mono text-[10px] uppercase tracking-wide text-slate-500">
              Effect
            </span>
            <select
              aria-label="Effect"
              value={inputs.effect}
              onChange={(e) =>
                update({ effect: e.target.value as EditableAction })
              }
              className={fieldInputClass}
            >
              {(Object.entries(EFFECT_LABEL) as [EditableAction, string][]).map(
                ([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                )
              )}
            </select>
          </label>
        );
      case "text":
        return (
          <label key={field} className="flex flex-col gap-1">
            <span className="font-mono text-[10px] uppercase tracking-wide text-slate-500">
              Text
            </span>
            <input
              aria-label="Text"
              value={inputs.text}
              onChange={(e) => update({ text: e.target.value })}
              placeholder={descriptor.hint}
              className={fieldInputClass}
            />
          </label>
        );
      case "threshold":
        return (
          <label key={field} className="flex flex-col gap-1">
            <span className="font-mono text-[10px] uppercase tracking-wide text-slate-500">
              Threshold · {inputs.threshold01.toFixed(2)}
            </span>
            <input
              type="range"
              aria-label="Threshold"
              min={0}
              max={1}
              step={0.01}
              value={inputs.threshold01}
              onChange={(e) => update({ threshold01: Number(e.target.value) })}
              className="w-full accent-violet-500"
            />
          </label>
        );
      case "limit":
        return (
          <label key={field} className="flex flex-col gap-1">
            <span className="font-mono text-[10px] uppercase tracking-wide text-slate-500">
              Limit
            </span>
            <input
              type="number"
              aria-label="Limit"
              min={1}
              value={inputs.limit}
              onChange={(e) => update({ limit: Number(e.target.value) })}
              className={fieldInputClass}
            />
          </label>
        );
      default:
        return null;
    }
  };

  return (
    <form
      className="flex h-full w-full flex-col"
      onSubmit={(e) => {
        e.preventDefault();
        commit();
      }}
    >
      <div className="flex items-center gap-2 border-b border-slate-900/60 px-3 py-3">
        <button
          type="button"
          aria-label="Back to command palette"
          onClick={onExit}
          className="flex items-center justify-center rounded p-1 text-slate-500 transition hover:bg-slate-800/40 hover:text-slate-200"
        >
          <ArrowLeft className="h-4 w-4" />
        </button>
        <div className="min-w-0">
          <div className="truncate text-sm font-medium text-slate-100">
            {descriptor.label}
          </div>
          <div className="truncate font-mono text-[10px] text-slate-500">
            {descriptor.hint}
          </div>
        </div>
      </div>

      <div className="flex flex-col gap-3 px-3 py-3">
        {descriptor.fields.map(renderField)}
      </div>

      <div className="flex items-center justify-between border-t border-slate-800/80 bg-slate-950/90 px-4 py-2.5 text-xs">
        <div className="min-w-0 truncate font-mono text-[10px] text-violet-300">
          {descriptor.preview(inputs)}
        </div>
        <button
          type="submit"
          disabled={!ready}
          className={cn(
            "flex items-center gap-1.5 rounded-md border px-3 py-1.5 font-mono text-[11px] transition",
            ready
              ? "border-violet-500/40 bg-violet-500/10 text-violet-200 hover:bg-violet-500/20"
              : "cursor-not-allowed border-slate-800 text-slate-600"
          )}
        >
          <Play className="h-3 w-3" />
          Run
        </button>
      </div>
    </form>
  );
};
