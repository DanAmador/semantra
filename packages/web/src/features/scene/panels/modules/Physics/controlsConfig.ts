import type {
  AxisForceParams,
  ChargeForceParams,
  CollideForceParams,
  GravitySinksParams,
  LinkForceParams,
  RadialForceParams,
  SemanticShellFieldParams,
} from "@/features/scene/graph/simulation/domain/forceEngine/forceParams";
import type { OriginAlignmentForceParams } from "@/features/scene/graph/simulation/forces/originAlignmentForce";

export type SliderParamRecord = Record<string, unknown>;

interface SliderFieldConfig<TParams extends SliderParamRecord = SliderParamRecord> {
  key: Extract<keyof TParams, string>;
  label: string;
  defaultValue: number;
  min: number;
  max: number;
  step?: number;
  description?: string;
}

interface SliderFieldGroup<TParams extends SliderParamRecord = SliderParamRecord> {
  columns?: 1 | 2;
  fields: readonly SliderFieldConfig<TParams>[];
}

export interface ForceEditorConfig<
  TParams extends SliderParamRecord = SliderParamRecord,
> {
  title?: string;
  groups: readonly SliderFieldGroup<TParams>[];
}

export const FORCE_EDITOR_CONFIGS = {
  link: {
    groups: [
      {
        fields: [
          { key: "strength", label: "Strength", defaultValue: 0, min: 0, max: 1, step: 0.01 },
          // Every built-in preset's distance is a step of this slider (Tree's is 30, #207), so the
          // thumb shows it and a nudge can come back to it.
          { key: "distance", label: "Distance", defaultValue: 200, min: 10, max: 1000, step: 10 },
        ],
      },
    ],
  } satisfies ForceEditorConfig<LinkForceParams>,
  charge: {
    groups: [
      {
        fields: [
          { key: "strength", label: "Strength", defaultValue: 0, min: -1000, max: 100, step: 10 },
          {
            key: "distanceMax",
            label: "Distance max",
            defaultValue: 300,
            min: 100,
            max: 2000,
            step: 50,
          },
        ],
      },
    ],
  } satisfies ForceEditorConfig<ChargeForceParams>,
  originAlign: {
    groups: [
      {
        fields: [
          { key: "strength", label: "Pull strength", defaultValue: 0, min: 0, max: 1, step: 0.01 },
        ],
      },
    ],
  } satisfies ForceEditorConfig<OriginAlignmentForceParams>,
  collide: {
    groups: [
      {
        fields: [
          // Likewise for the presets' radii (9 in Tree, 12 to 16 elsewhere).
          { key: "radiusBase", label: "Radius base", defaultValue: 12, min: 2, max: 200, step: 1 },
          { key: "strength", label: "Strength", defaultValue: 0.8, min: 0, max: 1, step: 0.01 },
          { key: "iterations", label: "Iterations", defaultValue: 2, min: 1, max: 5, step: 1 },
        ],
      },
    ],
  } satisfies ForceEditorConfig<CollideForceParams>,
  radial: {
    groups: [
      {
        fields: [
          { key: "radius", label: "Radius", defaultValue: 800, min: 100, max: 2000, step: 50 },
          { key: "strength", label: "Strength", defaultValue: 0.2, min: 0, max: 1, step: 0.01 },
        ],
      },
    ],
  } satisfies ForceEditorConfig<RadialForceParams>,
  axis: {
    groups: [
      {
        fields: [
          { key: "strength", label: "Strength", defaultValue: 0, min: 0, max: 1, step: 0.01 },
        ],
      },
    ],
  } satisfies ForceEditorConfig<AxisForceParams>,
  gravitySinks: {
    title: "Field",
    groups: [
      {
        fields: [
          { key: "strength01", label: "Strength", defaultValue: 0, min: 0, max: 1, step: 0.01 },
        ],
      },
      {
        columns: 2,
        fields: [
          { key: "repel01", label: "Repel", defaultValue: 0, min: 0, max: 1, step: 0.01 },
          {
            key: "coreRadius01",
            label: "Core radius",
            defaultValue: 0,
            min: 0,
            max: 1,
            step: 0.01,
          },
          { key: "falloff01", label: "Falloff", defaultValue: 0, min: 0, max: 1, step: 0.01 },
          {
            key: "softening01",
            label: "Softening",
            defaultValue: 0,
            min: 0,
            max: 1,
            step: 0.01,
          },
        ],
      },
      {
        fields: [
          { key: "maxAccel01", label: "Max accel", defaultValue: 0, min: 0, max: 1, step: 0.01 },
        ],
      },
    ],
  } satisfies ForceEditorConfig<GravitySinksParams>,
  semanticSinks: {
    title: "Semantic Shell Field",
    groups: [],
  } satisfies ForceEditorConfig<SemanticShellFieldParams>,
} as const;

export const getForceEditorConfig = (forceId: string): ForceEditorConfig | null => {
  if (forceId === "x" || forceId === "y" || forceId === "z") {
    return FORCE_EDITOR_CONFIGS.axis;
  }

  if (forceId in FORCE_EDITOR_CONFIGS) {
    return FORCE_EDITOR_CONFIGS[forceId as keyof typeof FORCE_EDITOR_CONFIGS];
  }

  return null;
};

/**
 * What a force's slider means in one layout, where that is more than its label says. Tree mode
 * sizes its tree from two of them (`treeFrameLayout.ts`), and a tree under 700 units across is
 * opened up to that span whatever they are, so there they change its shape and not its size.
 */
export const forceFieldHint = (forceId: string, fieldKey: string, layoutMode: string): string | undefined => {
  if (layoutMode !== "tree") return undefined;
  if (forceId === "link" && fieldKey === "distance") {
    return "In Tree, the shortest distance from a node to its child. A small tree is opened up to a readable size either way, so there this changes its shape, not its size.";
  }
  if (forceId === "collide" && fieldKey === "radiusBase") {
    return "In Tree, the least room a node keeps. Above it, a node's room follows the size of its dot.";
  }
  return undefined;
};

export const resolveSliderValue = (value: unknown, defaultValue: number) =>
  typeof value === "number" && Number.isFinite(value) ? value : defaultValue;
