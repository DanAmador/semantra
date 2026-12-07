import type { BlueprintSummary } from "@semantra/core";

import { cn } from "@/shared/lib/utils";

/** The glyph's side, and the room kept round its dots, in px. */
const SIDE = 32;
const PAD = 7;

/** Its kinds round a circle, the first on the left, as the Blueprint map places them. */
const spots = (names: readonly string[]): Map<string, { x: number; y: number }> => {
  const centre = SIDE / 2;
  const radius = centre - PAD;
  return new Map(
    names.map((name, index) => {
      const angle = Math.PI + (2 * Math.PI * index) / Math.max(1, names.length);
      return [
        name,
        names.length === 1
          ? { x: centre, y: centre }
          : { x: centre + Math.cos(angle) * radius, y: centre + Math.sin(angle) * radius },
      ];
    }),
  );
};

/**
 * A library entry's mark on its closed row (#195): its Blueprint at icon size, dots for kinds and
 * lines for the relations between them. Drawn from the same summary as its preview, so two entries
 * of different shapes look different. Decoration: the row's words say what it is.
 */
export const BlueprintGlyph = ({
  summary,
  tone,
  className,
}: {
  /** `null` for an entry with no Blueprint kept yet: an empty mark. */
  summary: BlueprintSummary | null;
  /** The dots' colour: which entry, never which kind. */
  tone: string;
  className?: string;
}) => {
  const at = spots((summary?.kinds ?? []).map((kind) => kind.name));
  const lines = new Map<string, { from: string; to: string; containment: boolean; dashed: boolean }>();
  for (const relation of summary?.relations ?? []) {
    for (const pair of relation.pairs) {
      if (pair.from === pair.to) continue;
      const key = [pair.from, pair.to].sort().join("\u0000");
      const containment = relation.character === "containment";
      const known = lines.get(key);
      // Two kinds joined by several relations draw one line: the strongest of them.
      if (known && (known.containment || !containment)) continue;
      lines.set(key, {
        from: pair.from,
        to: pair.to,
        containment,
        dashed: relation.character === "similarity" || relation.character === "unknown",
      });
    }
  }
  return (
    <span
      aria-hidden="true"
      data-blueprint-glyph=""
      className={cn(
        "inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-border bg-background/70",
        className,
      )}
    >
      <svg width={SIDE} height={SIDE} viewBox={`0 0 ${SIDE} ${SIDE}`} className="text-foreground">
        {[...lines].map(([key, line]) => {
          const from = at.get(line.from);
          const to = at.get(line.to);
          if (!from || !to) return null;
          return (
            <line
              key={key}
              x1={from.x}
              y1={from.y}
              x2={to.x}
              y2={to.y}
              stroke="currentColor"
              strokeOpacity={0.45}
              strokeWidth={line.containment ? 1.6 : 1}
              strokeDasharray={line.dashed ? "2 2" : undefined}
            />
          );
        })}
        {[...at].map(([name, spot]) => (
          <circle key={name} cx={spot.x} cy={spot.y} r={3.1} fill={tone} stroke="hsl(var(--card))" strokeWidth={1} />
        ))}
      </svg>
    </span>
  );
};
