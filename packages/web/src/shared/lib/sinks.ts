import { MathUtils, type Vector3Like } from "three";

import type { SemanticShellSinkDescriptor } from "@/features/scene/graph/simulation/forces/semanticShellFieldForce";
import { parseColorHex, toHexString } from "@/shared/lib/color";
import { toFiniteNumber } from "@/shared/lib/math";

const DEFAULT_THRESHOLD = 0.35;
const DEFAULT_RADIUS = 0.08;

export type SinkLike = Partial<SemanticShellSinkDescriptor<unknown>>;

export const resolveThreshold01 = (sink: SinkLike): number =>
  MathUtils.clamp(toFiniteNumber(sink?.threshold01, DEFAULT_THRESHOLD), 0, 1);

export const resolveRadius01 = (sink: SinkLike): number => {
  const shell = sink?.shell ?? {};
  const legacyOuter = (shell as { outerRadius01?: number }).outerRadius01;
  const raw = Number.isFinite(shell.radius01)
    ? Number(shell.radius01)
    : Number.isFinite(legacyOuter)
      ? Number(legacyOuter)
      : DEFAULT_RADIUS;
  return MathUtils.clamp(raw, 0, 1);
};

export const resolveSinkSummary = (sink: SinkLike, index: number): string => {
  const query = String(sink?.queryText ?? "").trim();
  if (query) return query;
  const id = String(sink?.id ?? "");
  if (id) return id;
  return `Sink ${index + 1}`;
};

/**
 * The colours sinks are given, in this order: twelve calm inks, one for each sink "Group by meaning"
 * can make. Alike in lightness and muted, like the rest of the Scene; no orange and no teal, and
 * nothing near the signal, which marks what is selected.
 */
export const SEMANTIC_SINK_PALETTE = [
  0x4273b0, // blue
  0x977926, // ochre
  0xb0566e, // rose
  0x488452, // green
  0x795ea7, // violet
  0x5a798f, // slate
  0x924d7d, // plum
  0x737f3e, // moss
  0x555ba1, // indigo
  0x8a7759, // sand
  0x936f94, // mauve
  0x736e67, // stone
] as const;

export const DEFAULT_SEMANTIC_SINK_COLOR: number = SEMANTIC_SINK_PALETTE[0];

type SemanticSinkColorValue = number | string | null | undefined;

const parseSemanticSinkColor = (value: SemanticSinkColorValue): number | null => {
  return parseColorHex(value);
};

export const resolveSemanticSinkColor = (value: SemanticSinkColorValue) =>
  parseSemanticSinkColor(value) ?? DEFAULT_SEMANTIC_SINK_COLOR;

export const toSemanticSinkColorHex = (value: number) => toHexString(value);

type SemanticSinkColorSource =
  | { color?: SemanticSinkColorValue }
  | number
  | string
  | null
  | undefined;

/** The palette colour the fewest of `sources` wear, the earliest on a tie: the same sinks get the same colours every time. */
const pickSemanticSinkColor = (sources: readonly SemanticSinkColorSource[] = []): number => {
  const worn = sources.map((source) => parseSemanticSinkColor(typeof source === "object" ? source?.color : source));
  const uses = SEMANTIC_SINK_PALETTE.map((color) => worn.filter((other) => other === color).length);
  return SEMANTIC_SINK_PALETTE[uses.indexOf(Math.min(...uses))];
};

export const createSemanticSink = (
  sources?: readonly SemanticSinkColorSource[]
) => ({
  id: `semantic-${Date.now().toString(36)}`,
  position: { x: 0, y: 0, z: 0 } as Vector3Like,
  queryText: "",
  threshold01: 0.35,
  color: pickSemanticSinkColor(sources),
  shell: { radius01: 0.08 },
});

export { createOriginGravitySink } from "./originGravitySink";
