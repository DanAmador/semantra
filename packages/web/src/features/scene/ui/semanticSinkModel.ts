import type { Vector3Like } from "three";

import type { SinkErrorInfo } from "@/features/scene/graph/simulation/state";
import {
  createSemanticSink,
  DEFAULT_SEMANTIC_SINK_COLOR,
  resolveRadius01,
  resolveSemanticSinkColor,
  resolveSinkSummary,
  resolveThreshold01,
  toSemanticSinkColorHex,
  type SinkLike,
} from "@/shared/lib/sinks";
import type { SemanticShellSinkDescriptor } from "@/shared/types/forces";

export const SEMANTIC_SINK_SPEC_ID = "semanticSinks";

export type SemanticSinkPatch = Partial<
  Pick<
    SemanticShellSinkDescriptor<unknown>,
    "queryText" | "threshold01" | "color" | "useEmbeddings" | "handle" | "position"
  >
> & {
  /**
   * UI-level radius in `[0,1]`. The editor exposes it (via `shell.radius01`),
   * but it is persisted onto the attract binding as `params.radius`, hence it
   * is a first-class patch field here rather than a descriptor pick.
   */
  readonly radius01?: number;
};

export type SemanticSinkShellPatch = NonNullable<
  SemanticShellSinkDescriptor<unknown>["shell"]
>;

export const normalizeSemanticSinkPosition = (position: Vector3Like) => ({
  x: Number(position.x) || 0,
  y: Number(position.y) || 0,
  z: Number(position.z ?? 0) || 0,
});

export const createSemanticSinkAtPosition = (
  sinks: readonly SinkLike[],
  position: Vector3Like,
) => ({
  ...createSemanticSink(sinks),
  position: normalizeSemanticSinkPosition(position),
});

const DEFAULT_SNAPSHOT_FIELDS = {
  sink: null,
  index: -1,
  queryText: "",
  threshold01: 0.35,
  radius01: 0.08,
  colorValue: DEFAULT_SEMANTIC_SINK_COLOR,
  colorHex: toSemanticSinkColorHex(DEFAULT_SEMANTIC_SINK_COLOR),
  useEmbeddings: false,
} as const;

export const resolveSemanticSinkEditorSnapshot = (
  targetId: string | null,
  sinks: readonly SinkLike[],
  sinkError?: SinkErrorInfo,
) => {
  if (!targetId) {
    return { ...DEFAULT_SNAPSHOT_FIELDS, targetId, summary: "", sinkError } as const;
  }

  const index = sinks.findIndex((sink) => String(sink?.id ?? "") === targetId);
  const sink = index >= 0 ? sinks[index] : null;
  if (!sink) {
    return { ...DEFAULT_SNAPSHOT_FIELDS, targetId, summary: targetId, sinkError } as const;
  }

  const colorValue = resolveSemanticSinkColor(sink.color);
  return {
    targetId,
    sink,
    index,
    id: String(sink.id),
    summary: resolveSinkSummary(sink, index),
    queryText: String(sink.queryText ?? ""),
    threshold01: resolveThreshold01(sink),
    radius01: resolveRadius01(sink),
    colorValue,
    colorHex: toSemanticSinkColorHex(colorValue),
    useEmbeddings: Boolean(sink.useEmbeddings),
    sinkError,
  } as const;
};
