import iwanthue from "iwanthue";
import { MathUtils, type Vector3Like } from "three";

import type { SemanticShellSinkDescriptor } from "@/features/scene/graph/simulation/forces/semanticShellFieldForce";
import {
  colorDistance,
  parseColorHex,
  toHexString,
} from "@/shared/lib/color";
import { toFiniteNumber } from "@/shared/lib/math";
import { sinkNames } from "@/shared/lib/sinkNames";
import type { GravitySinkDescriptor } from "@/shared/types/forces";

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

export const resolveSinkLabel = (sink: SinkLike, index: number): string => {
  const query = String(sink?.queryText ?? "").trim();
  if (query) return query.slice(0, 2).toUpperCase();
  return `${sinkNames().one.charAt(0).toUpperCase()}${index + 1}`;
};

export const resolveSinkSummary = (sink: SinkLike, index: number): string => {
  const query = String(sink?.queryText ?? "").trim();
  if (query) return query;
  const id = String(sink?.id ?? "");
  if (id) return id;
  return `Sink ${index + 1}`;
};

export const DEFAULT_SEMANTIC_SINK_COLOR = 0x8b5cf6;
export const SEMANTIC_SINK_VENN_LAYER = 10;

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

const resolveExistingColors = (
  sources?: readonly SemanticSinkColorSource[]
) => {
  if (!sources) return [];
  const colors: number[] = [];
  for (const source of sources) {
    if (typeof source === "object" && source) {
      const parsed = parseSemanticSinkColor(source.color);
      if (parsed !== null) colors.push(parsed);
      continue;
    }
    const parsed = parseSemanticSinkColor(source);
    if (parsed !== null) colors.push(parsed);
  }
  return Array.from(new Set(colors));
};

const pickSemanticSinkColor = (
  sources?: readonly SemanticSinkColorSource[]
) => {
  const existing = resolveExistingColors(sources);
  const targetCount = Math.max(existing.length + 1, 6);

  try {
    const palette = iwanthue(targetCount, { clustering: "force-vector" });
    const candidates = palette
      .map((hex) => parseSemanticSinkColor(hex))
      .filter((value): value is number => value !== null);
    if (candidates.length === 0) return DEFAULT_SEMANTIC_SINK_COLOR;

    if (existing.length === 0) {
      return candidates[0] ?? DEFAULT_SEMANTIC_SINK_COLOR;
    }

    const existingSet = new Set(existing);
    let best = candidates[0] ?? DEFAULT_SEMANTIC_SINK_COLOR;
    let bestDistance = -1;

    for (const candidate of candidates) {
      if (existingSet.has(candidate)) continue;
      let minDist = Number.POSITIVE_INFINITY;
      for (const current of existing) {
        const dist = colorDistance(candidate, current);
        if (dist < minDist) minDist = dist;
      }
      if (minDist > bestDistance) {
        bestDistance = minDist;
        best = candidate;
      }
    }

    return best;
  } catch (error) {
    console.error("iwanthue failed:", error);
    return DEFAULT_SEMANTIC_SINK_COLOR;
  }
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

export const createOriginGravitySink = <Node,>(
  strength01 = 1
): GravitySinkDescriptor<Node> => ({
  id: "origin",
  position: { x: 0, y: 0, z: 0 },
  strength01,
  shell: { innerRadius01: 0.2, outerRadius01: 0.9, kp01: 0.72, kd01: 0.58 },
});
