import { useLayoutEffect, useRef, useState } from "react";

import { activeSequenceOf, useSequenceStore } from "@/entities/query/store/sequenceStore";
import { useSceneTheme } from "@/features/scene/canvas/useSceneTheme";
import { BlockLabelEditor } from "@/features/scene/sequence/BlockLabelEditor";
import { blockTitle } from "@/features/scene/sequence/blockNaming";
import { cn } from "@/shared/lib/utils";

/**
 * About six characters of the title, in em: a sans glyph averages a little over half an em wide.
 *
 * ponytail: a constant, not a measured string; a run of wide capitals reads as about five characters. The ceiling
 * is one title width wrong by a character, never a title cut to a letter.
 */
const SIX_CHARS_EM = 6 * 0.55;

/**
 * The current step's title, in the canvas top bar.
 *
 * The top bar is the PRIMARY rename surface because position within a sequence is
 * scene-wide state, the same reason the Timeline is a docked Panel rather than something
 * that floats over the Scene. Renders null with no active sequence or no current block, so a
 * visitor who has never captured anything sees no new chrome.
 *
 * Sans, not mono: a title is prose, and mono is reserved for data literals.
 *
 * The chip reads "Step N" and the title after it. The title keeps its place in the layout, so the
 * slot's size never depends on whether it shows, and it gives way whole (hidden, the full title in
 * the chip's tooltip and name) when the slot leaves it room for fewer than about six characters:
 * "Step L" reads as a glitch (ticket semantra/scene-ux/101).
 */
export const CurrentBlockTitle = () => {
  // Light or dark (#131).
  const sceneTheme = useSceneTheme();
  const sequences = useSequenceStore((s) => s.sequences);
  const activeSequenceId = useSequenceStore((s) => s.activeSequenceId);
  const currentBlockIndex = useSequenceStore((s) => s.currentBlockIndex);
  const [isEditing, setIsEditing] = useState(false);
  const [titleFits, setTitleFits] = useState(true);
  const titleRef = useRef<HTMLSpanElement>(null);

  const sequence = activeSequenceOf({ sequences, activeSequenceId });
  const block = currentBlockIndex === null ? undefined : sequence?.blocks[currentBlockIndex];
  const shown = block !== undefined && currentBlockIndex !== null && !isEditing;

  // The title's visible width is the slot's room for it: it is cut by the slot, not by its own text.
  // Whole, or six characters at least: it shows when it is not cut at all or its room reaches six characters.
  useLayoutEffect(() => {
    const title = titleRef.current;
    if (!shown || !title) return;
    const measure = () => {
      const fontPx = Number.parseFloat(getComputedStyle(title).fontSize) || 13;
      setTitleFits(title.scrollWidth <= title.clientWidth || title.clientWidth >= SIX_CHARS_EM * fontPx);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(title);
    return () => observer.disconnect();
  }, [shown, block?.id, block?.label]);

  if (!block || currentBlockIndex === null) return null;

  // Same name the tile shows, narration title included.
  const label = blockTitle(block, currentBlockIndex);

  if (isEditing) {
    return (
      <BlockLabelEditor
        initialValue={block.label ?? ""}
        ariaLabel={`Rename ${label}`}
        className="h-7 w-44 text-[13px]"
        onCommit={(next) => {
          setIsEditing(false);
          useSequenceStore.getState().setBlockLabel(block.id, next);
        }}
        onCancel={() => setIsEditing(false)}
      />
    );
  }

  return (
    <button
      type="button"
      onClick={() => setIsEditing(true)}
      title={`Rename this step: ${label}`}
      aria-label={`Step ${currentBlockIndex + 1}: ${label}`}
      className="flex max-w-full min-w-0 items-baseline gap-1.5 rounded px-1.5 py-0.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-1"
    >
      <span className="shrink-0 whitespace-nowrap text-[12px]" style={{ color: sceneTheme.label.textSecondary }}>
        Step {currentBlockIndex + 1}
      </span>
      <span
        ref={titleRef}
        className={cn("truncate text-[13px]", !titleFits && "invisible")}
        style={{ color: sceneTheme.label.text }}
      >
        {label}
      </span>
    </button>
  );
};
