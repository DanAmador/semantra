import { useEffect, useRef, useState } from "react";

import type { BlockStats } from "@/entities/query/model/blockStats";
import type { QueryBlock } from "@/entities/query/model/querySequence";
import { SCENE_DANGER_COLOR } from "@/features/scene/canvas/sceneTheme";
import { useSceneTheme } from "@/features/scene/canvas/useSceneTheme";
import { getNodeTypeColor } from "@/features/scene/graph/style/graphVisualStyleStore";
import { BlockLabelEditor } from "@/features/scene/sequence/BlockLabelEditor";
import { blockTitle } from "@/features/scene/sequence/blockNaming";
import { layoutConstellation } from "@/features/scene/sequence/constellation";
import { revealTileInStrip } from "@/features/scene/sequence/revealTileInStrip";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/shared/ui";

export const THUMB_W = 152;
export const THUMB_H = 92;

// The scene theme (`useSceneTheme`, light or dark, #131) supplies the chrome:
// its ink marks the current block and nothing else, its ramp is the tile's
// surfaces and rules, its label tones are the text. `SCENE_DANGER_COLOR` is the
// failure pip in both themes. Data hues come from getNodeTypeColor so a
// thumbnail matches the 3D scene's type colours.

interface BlockThumbnailProps {
  block: QueryBlock;
  index: number;
  /** Absent means the block has never run. Presence, not a non-zero count, is the discriminator. */
  stats?: BlockStats;
  isCurrent: boolean;
  failedHandles?: readonly string[];
  onSelect: (index: number) => void;
  /**
   * Rename this block. With no edit handler at all (rename, update, move, delete), the tile is
   * read-only: no menu and no rename editor, and a click still visits it.
   */
  onRename?: (blockId: string, label: string) => void;
  /**
   * Replace what this block declares with the live query set. Surfaced as
   * "Update block": the ONE way to overwrite a block, because Capture always
   * makes a new one.
   */
  onRecapture?: (blockId: string) => void;
  /** Swap this block with its predecessor. Absent disables the menu item. */
  onMoveLeft?: (blockId: string) => void;
  /** Swap this block with its successor. Absent disables the menu item. */
  onMoveRight?: (blockId: string) => void;
  /** Remove this block from its sequence. */
  onDelete?: (blockId: string) => void;
  /** Whether this is the last block in its sequence, to disable Move right. */
  isLast?: boolean;
  /**
   * The live queries no longer match what this block declares. Only ever true for
   * the current block: drift is measured against the scene, and the scene can only
   * correspond to one block at a time.
   */
  hasDrift?: boolean;
}

export const BlockThumbnail = ({
  block,
  index,
  stats,
  isCurrent,
  failedHandles,
  onSelect,
  onRename,
  onRecapture,
  onMoveLeft,
  onMoveRight,
  onDelete,
  isLast = false,
  hasDrift = false,
}: BlockThumbnailProps) => {
  // Light or dark (#131): chrome and the constellation's links follow the scene theme.
  const sceneTheme = useSceneTheme();
  const [isEditing, setIsEditing] = useState(false);
  const tileRef = useRef<HTMLButtonElement>(null);

  // The strip scrolls horizontally, and a freshly captured (or tour-selected)
  // block can land out of sight past its right edge, which made Capture look
  // like it had done nothing. Scrolls the strip ALONE (see `revealTileInStrip`).
  useEffect(() => {
    if (isCurrent && tileRef.current) revealTileInStrip(tileRef.current);
  }, [isCurrent]);
  const queryCount = `${block.enables.length} ${block.enables.length === 1 ? "query" : "queries"}`;
  // An explicit label wins, then the beat's own title, then the positional
  // fallback. Shared with the top bar and Scene Queries header via `blockTitle`.
  const title = blockTitle(block, index);
  const failed = failedHandles?.length ?? 0;
  const editable = Boolean(onRename || onRecapture || onMoveLeft || onMoveRight || onDelete);
  const constellation = stats
    ? layoutConstellation(stats, { width: THUMB_W, height: THUMB_H })
    : null;

  const tile = (
    <button
      ref={tileRef}
      type="button"
      onClick={() => onSelect(index)}
      aria-current={isCurrent ? "step" : undefined}
      aria-label={
        // The failure clause carries the pip's meaning into the accessible
        // name, because the pip itself is aria-hidden decoration.
        [
          stats
            ? `${title}. ${stats.nodes} nodes, ${stats.edges} edges.`
            : `${title}. ${queryCount}, not yet visited.`,
          failed > 0
            ? `${failed} of this block's queries failed to load.`
            : undefined,
          // Same treatment as the failure pip: the dot is aria-hidden
          // decoration, so its meaning has to live in the accessible name.
          hasDrift
            ? "Unsaved changes. Choose Update block to save them into this block."
            : undefined,
        ]
          .filter(Boolean)
          .join(" ")
      }
      className="group relative shrink-0 overflow-hidden rounded-xl border text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-1"
      style={{
        width: THUMB_W,
        height: THUMB_H,
        borderColor: isCurrent ? sceneTheme.ink : sceneTheme.ramp[700],
        backgroundColor: isCurrent
          ? sceneTheme.ramp[900]
          : sceneTheme.ramp[950],
        // Ember ring on keyboard focus only. Timeline traversal was previously
        // invisible to keyboard users.
        ["--tw-ring-color" as string]: sceneTheme.ink,
        ["--tw-ring-offset-color" as string]: sceneTheme.ramp[950],
      }}
    >
      {/* The constellation fades in on hover and stays on for the current block,
          because touch has no hover and the block you care about should be the one
          showing. An in-place swap inside the tile, never a floating tooltip. */}
      {constellation && (
        <svg
          aria-hidden="true"
          viewBox={`0 0 ${THUMB_W} ${THUMB_H}`}
          className={`absolute inset-0 transition-opacity duration-200 ${
            isCurrent ? "opacity-100" : "opacity-0 group-hover:opacity-100"
          }`}
        >
          {constellation.edges.map((edge, i) => (
            <line
              key={`edge-${i}`}
              x1={edge.x1}
              y1={edge.y1}
              x2={edge.x2}
              y2={edge.y2}
              stroke={sceneTheme.edge.rest}
              strokeOpacity={0.35}
              strokeWidth={1}
            />
          ))}
          {constellation.dots.map((dot) => (
            <circle
              key={dot.kind}
              cx={dot.cx}
              cy={dot.cy}
              r={dot.r}
              fill={getNodeTypeColor(dot.kind)}
              fillOpacity={0.85}
            />
          ))}
        </svg>
      )}

      {/* Resting state: label plus counts. Mono because counts are data literals;
          24 and 13 because the scale is 12 · 13 · 14 · 15 · 18 · 24 · 32. */}
      <span
        className={`absolute inset-0 flex flex-col justify-between p-2.5 transition-opacity duration-200 ${
          isCurrent ? "opacity-0" : "opacity-100 group-hover:opacity-0"
        }`}
      >
        {isEditing ? (
          <BlockLabelEditor
            initialValue={block.label ?? ""}
            ariaLabel={`Rename ${title}`}
            className="h-6 w-full text-[12px]"
            onCommit={(next) => {
              setIsEditing(false);
              onRename?.(block.id, next);
            }}
            onCancel={() => setIsEditing(false)}
          />
        ) : (
          <span className="truncate text-[12px]" style={{ color: sceneTheme.label.textSecondary }}>
            {title}
          </span>
        )}
        {stats ? (
          <span className="flex items-baseline gap-1.5">
            <span
              className="font-mono text-[24px] leading-none"
              style={{ color: sceneTheme.label.text }}
            >
              {stats.nodes}n
            </span>
            <span
              className="font-mono text-[13px] leading-none"
              style={{ color: sceneTheme.label.textSecondary }}
            >
              {stats.edges}e
            </span>
          </span>
        ) : (
          <span
            className="font-mono text-[13px]"
            style={{ color: sceneTheme.label.textSecondary }}
          >
            {queryCount}
          </span>
        )}
      </span>

      {/* Slim stacked kind bar along the bottom edge. */}
      {stats && stats.nodes > 0 && (
        <span aria-hidden="true" className="absolute inset-x-0 bottom-0 flex h-1">
          {stats.kinds.map(({ kind, count }) => (
            <span
              key={kind}
              style={{
                width: `${(count / stats.nodes) * 100}%`,
                backgroundColor: getNodeTypeColor(kind),
              }}
            />
          ))}
        </span>
      )}

      {hasDrift && (
        // Top-LEFT so it can never collide with the failure pip, and hollow
        // rather than filled so the two read as different classes of thing.
        // Not ember: design.md reserves that for "this is the current block".
        <span
          aria-hidden="true"
          className="absolute top-2 left-2 h-1.5 w-1.5 rounded-full border"
          style={{ borderColor: sceneTheme.label.text }}
        />
      )}

      {failed > 0 && (
        // The pip is decorative; the failure itself is folded into the button's
        // aria-label instead. A bare `title` on a span is announced
        // inconsistently across screen readers, and this was the only place the
        // information existed, so a screen-reader user could not tell a failed
        // block from a healthy one (WCAG 1.1.1, 4.1.2).
        <span
          aria-hidden="true"
          className="absolute top-2 right-2 h-1.5 w-1.5 rounded-full"
          style={{ backgroundColor: SCENE_DANGER_COLOR }}
        />
      )}
    </button>
  );

  // No edit handler at all: a read-only step (a generated Timeline, scene-ux §3.5). No menu and no
  // rename editor, whose items would all do nothing; a click still visits the step.
  if (!editable) return tile;

  return (
    // modal={false}: a modal menu's trapped FocusScope fights BlockLabelEditor's
    // own focus() call (the input lives in the trigger, outside the menu's
    // content), stealing focus back and instantly auto-committing the edit.
    // Non-modal keeps Escape/outside-click dismissal but drops that trap; the
    // menu still closes on Rename because DismissableLayer dismisses once focus
    // moves to the new input.
    <ContextMenu modal={false}>
      <ContextMenuTrigger asChild>{tile}</ContextMenuTrigger>
      <ContextMenuContent className="w-44">
        <ContextMenuItem
          onSelect={(event) => {
            // Renaming is editorial, never navigational: do not fire onSelect.
            event.preventDefault();
            setIsEditing(true);
          }}
        >
          Rename
        </ContextMenuItem>
        {/* The explicit overwrite. Capture never replaces a block. It writes the
            scene ON SCREEN, which belongs to the current block, so it is offered
            only there: on any other tile it would silently copy one block's
            scene into another, with no undo. */}
        <ContextMenuItem
          disabled={!isCurrent}
          onSelect={() => {
            if (isCurrent) onRecapture?.(block.id);
          }}
          className="flex-col items-start"
        >
          Update block
          {!isCurrent && (
            <span className="text-[11px]" style={{ color: sceneTheme.label.textSecondary }}>
              Open this block to update it
            </span>
          )}
        </ContextMenuItem>
        <ContextMenuItem disabled={index === 0} onSelect={() => onMoveLeft?.(block.id)}>
          Move left
        </ContextMenuItem>
        <ContextMenuItem disabled={isLast} onSelect={() => onMoveRight?.(block.id)}>
          Move right
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem onSelect={() => onDelete?.(block.id)}>Delete</ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
};
