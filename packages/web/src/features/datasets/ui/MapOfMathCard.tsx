import { LEAN_READY_MAPPING } from "@semantra/core";
import { Loader2 } from "lucide-react";

import { type ImportedGraph } from "@/features/datasets/model/importGraph";
import { MAP_OF_MATH_SAMPLE } from "@/features/datasets/model/sampleGraphs";
import type { useGraphImport } from "@/features/datasets/model/useGraphImport";
import { isEmbedded } from "@/shared/host/currentHost";
import { cn } from "@/shared/lib/utils";

/** A few areas of different sizes and the links between them: the map's own shape, in miniature. */
const AREAS: ReadonlyArray<{ x: number; y: number; r: number }> = [
  { x: 14, y: 15, r: 4.5 },
  { x: 33, y: 10, r: 3 },
  { x: 38, y: 27, r: 5.5 },
  { x: 22, y: 33, r: 3.5 },
  { x: 9, y: 36, r: 2.5 },
  { x: 29, y: 41, r: 2 },
];
const LINKS: ReadonlyArray<[number, number]> = [
  [0, 1],
  [0, 2],
  [0, 3],
  [1, 2],
  [2, 3],
  [3, 4],
  [3, 5],
  [2, 5],
];
/** The one area in the signal colour: a mark, as design.md allows it. */
const MARKED = 2;

const MapGlyph = () => (
  <svg viewBox="0 0 48 48" aria-hidden="true" className="h-12 w-12 shrink-0 text-muted-foreground">
    {LINKS.map(([a, b]) => (
      <line
        key={`${a}-${b}`}
        x1={AREAS[a]!.x}
        y1={AREAS[a]!.y}
        x2={AREAS[b]!.x}
        y2={AREAS[b]!.y}
        stroke="currentColor"
        strokeOpacity={0.45}
        strokeWidth={1}
      />
    ))}
    {AREAS.map((area, index) => (
      <circle
        key={index}
        cx={area.x}
        cy={area.y}
        r={area.r}
        className={index === MARKED ? "text-ring" : "text-foreground"}
        fill="currentColor"
      />
    ))}
  </svg>
);

interface MapOfMathCardProps {
  /** Owned by the parent, so this card and the file picker beside it share one import at a time. */
  importer: ReturnType<typeof useGraphImport>;
  /** Called with what the import made, once it is in the Scene. */
  onOpened?: (imported: readonly ImportedGraph[]) => void;
  /** Called on press, before the import settles: a host that yields its surface to the Scene. */
  onStart?: () => void;
  className?: string;
}

/**
 * The map of math, offered on the empty Scene: Mathlib's areas of mathematics, read by the Lean
 * entry's own mapping, as the Connector library's "Map of math" button reads it. The file ships with
 * the app, so a host that serves none (Obsidian) has no card.
 */
export const MapOfMathCard = ({ importer, onOpened, onStart, className }: MapOfMathCardProps) => {
  if (isEmbedded()) return null;
  const pending = importer.pending === MAP_OF_MATH_SAMPLE.buttonLabel;

  const open = async () => {
    onStart?.();
    const imported = await importer.importSample(MAP_OF_MATH_SAMPLE, { readWith: LEAN_READY_MAPPING.id });
    if (imported) onOpened?.([imported]);
  };

  return (
    <button
      type="button"
      data-map-of-math-card=""
      disabled={importer.pending !== null}
      aria-busy={pending}
      onMouseDown={(event) => {
        // Keeps the palette's field focused, so the press runs before the box collapses.
        event.preventDefault();
      }}
      onClick={() => void open()}
      className={cn(
        "group flex w-full items-center gap-4 rounded-2xl border border-border bg-card/60 px-4 py-3.5 text-left transition-colors",
        "hover:border-foreground/25 hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        "disabled:cursor-wait disabled:opacity-70",
        className,
      )}
    >
      <MapGlyph />
      <span className="min-w-0">
        <span className="flex items-center gap-2 text-sm font-semibold text-foreground">
          {MAP_OF_MATH_SAMPLE.name}
          {pending ? <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" aria-hidden="true" /> : null}
        </span>
        <span className="mt-0.5 block text-caption leading-snug text-muted-foreground">
          {pending
            ? "Opening Mathlib's 81 areas…"
            : "Mathlib's 81 areas of mathematics, how much each leans on the others, and the famous theorems inside."}
        </span>
      </span>
    </button>
  );
};
