import { FORCE_TYPES } from "@/features/scene/graph/simulation/domain/forceEngine/forceTypes";
import { mergeForceSpecs } from "@/features/scene/graph/simulation/domain/forceEngine/mergeForceSpecs";
import type { ForceSpec } from "@/features/scene/graph/simulation/domain/forceEngine/types";
import { stableSignature as stableStringify } from "@/features/scene/graph/simulation/domain/stableSignature";
import {
  createOriginGravitySink,
  DEFAULT_GRAVITY_FIELD_MAPPING,
} from "@/features/scene/graph/simulation/forces/gravityFieldForce";
import { DEFAULT_SEMANTIC_SHELL_FIELD_MAPPING } from "@/features/scene/graph/simulation/forces/semanticShellFieldForce";
import { NODE_SALIENCE_SCALE_BOOST } from "@/features/scene/graph/view/Graph/Nodes/nodeConstants";
import type {
  ForcePipelineContribution,
  ForceSpecPatch,
  PresetTunableForce,
  SimulationPreset,
  SimulationPresetId,
} from "@/shared/types/simulation";

// Types moved to shared, re-exported here for scene-internal backwards compat.
export type {
  SimulationPreset,
  SimulationPresetId,
  SimulationPresetIconKey,
} from "@/shared/types/simulation";

/** Every force a preset without tunable data offers (was SimulationModeSwitcher's STANDARD_FORCE_IDS). */
export const STANDARD_FORCE_IDS: readonly string[] = [
  "link",
  "charge",
  "collide",
  "radial",
  "originAlign",
  "gravitySinks",
  "semanticSinks",
  "x",
  "y",
  "z",
];

const FORCE_WORDS: Record<string, string> = {
  link: "Links pull",
  charge: "Push apart",
  collide: "Keep apart",
  radial: "Ring pull",
  originAlign: "Pull to the middle",
  gravitySinks: "Gravity field",
  semanticSinks: "Meaning pull",
  x: "Hold across",
  y: "Hold up and down",
  z: "Hold in depth",
};

const force = (label: string, ...forceIds: string[]): PresetTunableForce => ({ label, forceIds });

/** The gravity field's strength is `strength01` (controlsConfig.ts), not `strength`. */
const GRAVITY_FIELD: PresetTunableForce = { label: "Gravity field", forceIds: ["gravitySinks"], param: "strength01" };

type KnownForceId =
  | "link"
  | "charge"
  | "collide"
  | "radial"
  | "x"
  | "y"
  | "z"
  | "clusterMeta"
  | "gravitySinks"
  | "semanticSinks"
  | "originAlign";

type StableParamNode =
  | string
  | number
  | boolean
  | null
  | undefined
  | object;

const p = (
  id: KnownForceId,
  patch: Readonly<{ enabled?: boolean; priority?: number; params?: ForceSpec["params"] }>
) => ({ id, ...patch });

const STATEFUL_PARAM_SPEC_IDS = new Set<string>(["gravitySinks", "semanticSinks"]);

const isPlainObject = (
  value: StableParamNode
): value is Record<string, StableParamNode> =>
  Boolean(value) && typeof value === "object" && !Array.isArray(value);

const stripStatefulParamsForComparison = (
  specId: string,
  params: ForceSpec["params"]
): ForceSpec["params"] => {
  if (!STATEFUL_PARAM_SPEC_IDS.has(specId)) return params;
  if (!isPlainObject(params)) return params;
  const { sinks: _sinks, mapping: _mapping, ...rest } = params;
  return rest as ForceSpec["params"];
};

const normalizeParamsForPreset = (
  specId: string,
  params: ForceSpec["params"],
  baseParams: ForceSpec["params"]
): ForceSpec["params"] => {
  if (!STATEFUL_PARAM_SPEC_IDS.has(specId)) return params;
  if (!isPlainObject(params)) return baseParams;
  if (!isPlainObject(baseParams)) return params;
  const { sinks: _sinks, mapping: _mapping, ...rest } = params;
  // Preserve base sinks/mapping so applying a preset to a fresh state is valid.
  return { ...baseParams, ...rest } as ForceSpec["params"];
};

/** Minimal preset contribution diffed against `baseSpecs`; stateful specs (sinks/mapping)
 *  are excluded from the diff so presets stay valid standalone. */
export const forceSpecsToContribution = (
  currentSpecs: readonly ForceSpec[],
  baseSpecs: readonly ForceSpec[] = BASE_FORCE_SPECS
): ForcePipelineContribution => {
  const currentById = new Map(currentSpecs.map((s) => [s.id, s]));

  const patches: ForceSpecPatch[] = [];

  // Only include specs that exist in the canonical base set. This keeps presets bounded and debuggable.
  for (const base of baseSpecs) {
    const cur = currentById.get(base.id);
    if (!cur) continue;

    const enabledChanged = cur.enabled !== base.enabled;
    const priorityChanged = (cur.priority ?? 0) !== (base.priority ?? 0);

    const baseComparable = stripStatefulParamsForComparison(base.id, base.params);
    const curComparable = stripStatefulParamsForComparison(cur.id, cur.params);
    const paramsChanged = stableStringify(curComparable) !== stableStringify(baseComparable);

    if (!enabledChanged && !priorityChanged && !paramsChanged) continue;

    patches.push({
      id: cur.id,
      enabled: enabledChanged ? cur.enabled : undefined,
      priority: priorityChanged ? cur.priority : undefined,
      params: paramsChanged
        ? normalizeParamsForPreset(cur.id, cur.params, base.params)
        : undefined,
    });
  }

  return { patches };
};


const BASE_FORCE_SPECS: readonly ForceSpec[] = [
  {
    id: "link",
    type: FORCE_TYPES.LINK,
    enabled: false,
    params: { strength: 0.7, distance: 220 },
  },
  {
    id: "charge",
    type: FORCE_TYPES.CHARGE,
    enabled: false,
    params: { strength: -90, distanceMax: 320 },
  },
  {
    id: "originAlign",
    type: FORCE_TYPES.ORIGIN_ALIGN,
    enabled: true,
    params: {
      strength: 0.18,
      respectFixed: true,
    },
  },
  {
    id: "collide",
    type: FORCE_TYPES.COLLIDE,
    enabled: false,
    params: { radiusBase: 12, strength: 0.9, iterations: 2 },
  },
  {
    id: "radial",
    type: FORCE_TYPES.RADIAL,
    enabled: false,
    params: { radius: 850, strength: 0.2 },
  },
  {
    id: "x",
    type: FORCE_TYPES.X,
    enabled: false,
    params: { strength: 0.25 },
  },
  {
    id: "y",
    type: FORCE_TYPES.Y,
    enabled: false,
    params: { strength: 0.25 },
  },
  {
    id: "z",
    type: FORCE_TYPES.Z,
    enabled: false,
    params: { strength: 0.25 },
  },
  {
    id: "clusterMeta",
    type: FORCE_TYPES.CLUSTER_META,
    enabled: false,
    params: { radius: 900 },
  },
  {
    id: "gravitySinks",
    type: FORCE_TYPES.GRAVITY_SINKS,
    enabled: false,
    params: {
      sinks: [createOriginGravitySink(1)],
      mapping: { ...DEFAULT_GRAVITY_FIELD_MAPPING },
      strength01: 0.65,
      repel01: 0.75,
      coreRadius01: 0.18,
      falloff01: 0.65,
      softening01: 0.15,
      maxAccel01: 0.7,
    },
  },
  {
    id: "semanticSinks",
    type: FORCE_TYPES.SEMANTIC_SHELL_FIELD,
    enabled: true,
    params: {
      sinks: [],
      mapping: { ...DEFAULT_SEMANTIC_SHELL_FIELD_MAPPING },
    },
  },
] as const;

const preserveParamsForSpecId = (
  specId: string,
  nextParams: ForceSpec["params"],
  prevParams: ForceSpec["params"]
) => {
  if (!prevParams) return nextParams;

  if (specId === "gravitySinks" || specId === "semanticSinks") {
    const next = isPlainObject(nextParams) ? nextParams : {};
    const prev = isPlainObject(prevParams) ? prevParams : {};
    return {
      ...next,
      sinks: Array.isArray(prev.sinks) ? prev.sinks : next.sinks,
      mapping: prev.mapping ?? next.mapping,
    } as ForceSpec["params"];
  }

  return nextParams;
};

const preserveStatefulParams = (
  nextSpecs: readonly ForceSpec[],
  prevSpecs: readonly ForceSpec[] | null | undefined
): ForceSpec[] => {
  if (!prevSpecs || prevSpecs.length === 0) return [...nextSpecs];

  const prevById = new Map(prevSpecs.map((s) => [s.id, s]));
  return nextSpecs.map((spec) => {
    const prev = prevById.get(spec.id);
    if (!prev) return spec;
    return {
      ...spec,
      params: preserveParamsForSpecId(spec.id, spec.params, prev.params),
    };
  });
};

export const resolvePresetForceSpecs = (
  preset: SimulationPreset,
  prevSpecs: readonly ForceSpec[] | null | undefined,
  dimensionality: 2 | 3 = 2
): ForceSpec[] => {
  const merged = mergeForceSpecs(BASE_FORCE_SPECS, [preset.contribution]);
  const withStateful = preserveStatefulParams(merged, prevSpecs);
  if (dimensionality === 2) {
    return withStateful.map((spec) =>
      spec.id === "z" ? { ...spec, enabled: false } : spec
    );
  }
  return withStateful;
};

/** True when `forceSpecs` differ from the preset's implied specs, ignoring stateful
 *  params (sinks/mappings) which are intentionally preserved across preset switches. */
export const isDirtyAgainstPreset = (
  currentSpecs: readonly ForceSpec[],
  preset: SimulationPreset
): boolean => {
  const resolved = resolvePresetForceSpecs(preset, currentSpecs);
  const currentContribution = forceSpecsToContribution(currentSpecs);
  const resolvedContribution = forceSpecsToContribution(resolved);
  return stableStringify(currentContribution) !== stableStringify(resolvedContribution);
};

export const BUILT_IN_PRESETS: readonly SimulationPreset[] = [
  {
    id: "cluster",
    label: "Cluster",
    description: "Groups nodes by semantic properties into clusters",
    iconKey: "cluster",
    layoutMode: "cluster",
    tunableForces: [force("Links pull", "link"), force("Push apart", "charge"), force("Keep apart", "collide"), force("Pull to the clusters", "x", "y", "z")],
    contribution: {
      patches: [
        p("radial", { enabled: false }),
        p("x", { enabled: true }),
        p("y", { enabled: true }),
        p("z", { enabled: true }),
        p("charge", { enabled: false }),
        p("link", { enabled: true, params: { strength: 0.45, distance: 270 } }),
        p("collide", { enabled: true, params: { radiusBase: 16, strength: 1, iterations: 3 } }),
        p("clusterMeta", {
          enabled: false,
          params: {
            radius: 1050,
            spreadRadius: 300,
            shellSpacing: 70,
            jitterStrength: 0.28,
          },
        }),
      ],
    },
  },
  {
    id: "radial",
    label: "Radial",
    description: "Circular/spherical layout with radial forces",
    iconKey: "radial",
    layoutMode: "radial",
    tunableForces: [force("Ring pull", "radial"), force("Links pull", "link"), force("Keep apart", "collide")],
    contribution: {
      patches: [
        p("radial", { enabled: true, params: { radius: 600, strength: 0.12 } }),
        p("x", { enabled: false }),
        p("y", { enabled: false }),
        p("z", { enabled: false }),
        p("charge", { enabled: false }),
        p("link", { enabled: true, params: { strength: 0.25, distance: 190 } }),
        p("collide", { enabled: true, params: { radiusBase: 14, strength: 0.9, iterations: 2 } }),
      ],
    },
  },
  {
    id: "force",
    label: "Force",
    description: "Structure-led layout; expanded nodes spread around their parent, with a light push apart in scenes of up to 2,000 nodes",
    iconKey: "force",
    layoutMode: "force",
    tunableForces: [force("Push apart", "charge"), force("Links pull", "link"), force("Keep apart", "collide")],
    contribution: {
      patches: [
        p("radial", { enabled: false }),
        p("x", { enabled: false }),
        p("y", { enabled: false }),
        p("z", { enabled: false }),
        // Weak, bounded many-body repulsion (#66): siblings of an expansion push
        // each other apart so they bloom all around their parent instead of
        // settling as a one-sided cone (links alone accept any arrangement at
        // rest length). distanceMax keeps it local (about one link length),
        // theta 0.9 keeps near-neighbour repulsion accurate, and maxNodes turns
        // it off in scenes of more than 2,000 nodes (a scene of exactly 2,000
        // keeps it) so the 5k-node tick budget is unchanged.
        p("charge", {
          enabled: true,
          params: { strength: -40, distanceMax: 300, theta: 0.9, maxNodes: 2000 },
        }),
        p("link", { enabled: true, params: { strength: 0.75, distance: 260 } }),
        p("collide", { enabled: true, params: { radiusBase: 14, strength: 0.85, iterations: 2 } }),
      ],
    },
  },
  {
    id: "tree",
    label: "Tree",
    description:
      "Lays the graph out as a tree: folders, then files, then their members. Works on any graph.",
    iconKey: "tree",
    layoutMode: "tree",
    // x/y/z strength is how firmly nodes hold their place in the tree.
    tunableForces: [force("Hold the tree", "x", "y", "z"), force("Links pull", "link"), force("Keep apart", "collide")],
    contribution: {
      patches: [
        p("radial", { enabled: false }),
        // x/y/z pull each node to its tree target (lib/hierarchy, fed through the
        // cluster-target channel). They alone hold the tree. Their strength is the anchor
        // knob: 1 is a fixed tree, 0 leaves nodes where they settle (charge is off and the
        // links are weak, so nothing else lays them out).
        p("x", { enabled: true, params: { strength: 0.3 } }),
        p("y", { enabled: true, params: { strength: 0.3 } }),
        p("z", { enabled: true, params: { strength: 0.3 } }),
        p("charge", { enabled: false }),
        // Per-link strength (#116, `lib/linkWeights.ts`): the tree's own edges and containment
        // links pull at this full strength, at the length the tree gives them, so physics holds
        // the tree and not only the anchors; cross-links (calls, imports, references) pull at
        // 0.15 of it, toward this rest length, and only lean on the tree. Before per-link
        // strength every link shared 0.02, since one value for all let cross-links drag a fifth
        // of the Graphify sample out of its subtree at 0.15.
        //
        // The rest length is also the tree's shortest parent-to-child distance, and the collide
        // radius the least room a node keeps (`treeFrameLayout.ts`). Both are sized to the dot a
        // node draws (#207). They were 14 and 60, sized to the spheres nodes drew as until #128
        // (radius 11 to 24): 9 is a leaf's dot (3.1) plus half the tree's gap, so collide never
        // asks for more than the tree gives its smallest node, and 30 is half the old length (at
        // 36 and 40 the Graphify sample's tree came out 3 to 5% larger and read no clearer).
        // Hover and click targets are larger than both lengths and overlap at this spacing; the
        // node whose centre is nearest the cursor wins (`instancedNodeRaycast.ts`).
        p("link", { enabled: true, params: { strength: 1, distance: 30 } }),
        // `dotFloor`: a large dot keeps the room of its own size at its most boosted. In 2D, where
        // the flattened tree is spaced by this force alone, two hubs side by side would overlap
        // at 9 each (their dots reach 10.8).
        p("collide", {
          enabled: true,
          params: { radiusBase: 9, strength: 0.9, iterations: 2, dotFloor: 1 + NODE_SALIENCE_SCALE_BOOST },
        }),
      ],
    },
  },
  {
    id: "placed",
    label: "Real places",
    description:
      "Keeps each node at the place its file gives it, such as a part's spot in a CAD model. Nodes that overlap are spread apart, and a dragged node springs back. With no places to keep, nodes are laid out as in Force.",
    iconKey: "placed",
    layoutMode: "placed",
    // x/y/z strength is how firmly nodes hold their real places.
    tunableForces: [force("Hold real places", "x", "y", "z")],
    contribution: {
      patches: [
        p("radial", { enabled: false }),
        // x/y/z pull each node back to its own place (lib/placedLayout, through the
        // cluster-target channel): the soft pins. Their strength is how firmly a node holds it.
        // An arranging Grouping adds a pull toward each node's Group centre to the same target.
        p("x", { enabled: true, params: { strength: 0.3 } }),
        p("y", { enabled: true, params: { strength: 0.3 } }),
        p("z", { enabled: true, params: { strength: 0.3 } }),
        // Only the geometry places nodes: links (a part's contacts) and charge would bend it.
        p("charge", { enabled: false }),
        p("link", { enabled: false }),
        // Overlapping places are spread once, in the targets. A live collide force would fight
        // the pull (it ignores the cooling alpha the pull scales by) and keep parts jiggling.
        p("collide", { enabled: false }),
      ],
    },
  },
  {
    id: "draft",
    label: "Draft",
    description: "Custom sandbox draft configuration",
    iconKey: "custom",
    devOnly: true,
    layoutMode: "force",
    tunableForces: [
      force("Links pull", "link"),
      force("Push apart", "charge"),
      force("Keep apart", "collide"),
      force("Ring pull", "radial"),
      force("Hold places", "x", "y", "z"),
      // No "Cluster pull": clusterMeta has no strength-like parameter (pre-flight P13).
      GRAVITY_FIELD,
    ],
    contribution: {
      patches: [
        p("radial", { enabled: false }),
        p("x", { enabled: false }),
        p("y", { enabled: false }),
        p("z", { enabled: false }),
        p("charge", { enabled: false }),
        p("link", { enabled: false }),
        p("collide", { enabled: false }),
        p("clusterMeta", { enabled: false }),
        p("gravitySinks", { enabled: false }),
      ],
    },
  },
] as const;

export const DEFAULT_SIMULATION_PRESET_ID = "force" satisfies SimulationPresetId;

export const getPresetTunableForces = (preset: SimulationPreset): readonly PresetTunableForce[] =>
  preset.tunableForces ??
  STANDARD_FORCE_IDS.map((id) => (id === "gravitySinks" ? GRAVITY_FIELD : { label: FORCE_WORDS[id] ?? id, forceIds: [id] }));

/** The force ids a preset exposes, in order (what PRESET_FORCE_IDS listed). */
export const presetForceIds = (preset: SimulationPreset): string[] =>
  getPresetTunableForces(preset).flatMap((tunable) => [...tunable.forceIds]);
