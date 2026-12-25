/** Worker-safe force registry (no React/JSX/Gizmo components): d3 forces plus the
 *  gravity/semantic/originAlign customs. clusterMeta is excluded, it's meta-only and
 *  only drives cluster seed positions on the main thread. */

import {
  forceCenter,
  forceLink,
  forceManyBody,
  forceRadial,
  forceX,
  forceY,
  forceZ,
} from "d3-force-3d";

import type {
  AxisForceParams,
  BoundedChargeForceParams,
  CollideForceParams,
  LinkForceParams,
  RadialForceParams,
 GravitySinksParams, SemanticShellFieldParams } from "@/features/scene/graph/simulation/domain/forceEngine/forceParams";
import { D3_FORCE_TYPES, FORCE_TYPES } from "@/features/scene/graph/simulation/domain/forceEngine/forceTypes";
import type {
  ForceDefinition,
  ForceRegistry,
  ForceRuntimeContext,
  ForceType,
} from "@/features/scene/graph/simulation/domain/forceEngine/types";
import { createGravityFieldForce } from "@/features/scene/graph/simulation/forces/gravityFieldForce";
import { createGridCollideForce } from "@/features/scene/graph/simulation/forces/gridCollideForce";
import { createLocalQueryTugForce } from "@/features/scene/graph/simulation/forces/localQueryTugForce";
import { createOriginAlignmentForce } from "@/features/scene/graph/simulation/forces/originAlignmentForce";
import { createSemanticShellFieldForce } from "@/features/scene/graph/simulation/forces/semanticShellFieldForce";
import type { SimulationLink, SimulationNode } from "@/features/scene/graph/simulation/state/simulationStore";
import { NODE_GEOMETRY_RADIUS, nodeDotRadius } from "@/features/scene/graph/view/Graph/Nodes/nodeConstants";
import type { GravitySinkDescriptor , SemanticShellSinkDescriptor } from "@/shared/types/forces";

/** Resolve gravity sinks from params (same logic as defaultRegistry, Worker-safe). */
const resolveGravitySinks = (
  params: GravitySinksParams,
  ctx: ForceRuntimeContext
): GravitySinkDescriptor<SimulationNode>[] => {
  const paramsSinks = params.sinks ?? [];
  if (paramsSinks.length > 0) {
    return paramsSinks.map((sink) => ({
      id: sink.id,
      position: sink.position ?? { x: 0, y: 0, z: 0 },
      strength01: sink.strength01 ?? 1,
    }));
  }
  return (ctx.gravity?.sinks ?? []).map((sink) => ({
    id: sink.id,
    position: sink.position,
    strength01: 1,
  }));
};

/** Resolve semantic sinks from params (same logic as defaultRegistry, Worker-safe). */
const resolveSemanticSinks = (
  params: SemanticShellFieldParams,
  ctx: ForceRuntimeContext
): SemanticShellSinkDescriptor<SimulationNode>[] => {
  const paramsSinks = params.sinks ?? [];
  if (paramsSinks.length > 0) {
    return paramsSinks.map((sink) => ({
      id: sink.id,
      position: sink.position,
      queryText: sink.queryText,
      threshold01: sink.threshold01,
      color: sink.color,
      shell: sink.shell,
    }));
  }
  return (ctx.semantic?.sinks ?? []).map((sink) => ({
    id: sink.id,
    position: sink.position,
    queryText: undefined,
    threshold01: undefined,
    color: undefined,
    shell: undefined,
  }));
};

/** d3's many-body default is 0.9; the worker's historical coarser value keeps
 *  specs that don't set `theta` (e.g. the PX12 benchmark pipeline) unchanged. */
const DEFAULT_CHARGE_THETA = 1.5;

/**
 * d3 many-body charge, switched off whenever it is initialized with more than
 * `maxNodes` nodes (the simulation re-initializes every force when its node
 * set changes). The boundary is inclusive: a scene of exactly `maxNodes`
 * nodes keeps its charge. Without `maxNodes` there is no limit.
 *
 * Every param the pipeline updates in place (`strength`, `distanceMax`,
 * `theta`, `maxNodes`; see `updateMutableForceParams`) has a setter here, so
 * editing one never disposes and recreates the force. Called with no argument
 * each returns its current value.
 */
const createBoundedCharge = (params: BoundedChargeForceParams) => {
  const manyBody = forceManyBody<SimulationNode>()
    .strength(params.strength)
    .distanceMax(params.distanceMax)
    .theta(params.theta ?? DEFAULT_CHARGE_THETA);
  const toLimit = (value: number | undefined) =>
    value !== undefined && Number.isFinite(value) ? value : Number.POSITIVE_INFINITY;
  let maxNodes = toLimit(params.maxNodes);
  let nodeCount = 0;
  let active = true;
  const initializeManyBody = manyBody.initialize as
    | ((nodes: SimulationNode[], ...rest: unknown[]) => void)
    | undefined;
  // Loose accessors: d3's typed setters return the force, its getters don't
  // exist in our d3-force-3d typings.
  const accessors = manyBody as unknown as Record<
    "strength" | "distanceMax" | "theta",
    (...value: [] | [number]) => unknown
  >;

  const force = (alpha: number) => {
    if (active) (manyBody as unknown as (alpha: number) => void)(alpha);
  };
  const accessor =
    (name: "strength" | "distanceMax" | "theta") =>
    (...value: [] | [number]) => {
      if (value.length === 0) return accessors[name]();
      accessors[name](value[0]);
      return force;
    };
  return Object.assign(force, {
    initialize: (nodes: SimulationNode[], ...rest: unknown[]) => {
      nodeCount = nodes.length;
      active = nodeCount <= maxNodes;
      initializeManyBody?.call(manyBody, nodes, ...rest);
    },
    strength: accessor("strength"),
    distanceMax: accessor("distanceMax"),
    theta: accessor("theta"),
    maxNodes: (...value: [] | [number]) => {
      if (value.length === 0) return maxNodes;
      maxNodes = toLimit(value[0]);
      // Re-derive against the scene this force was last initialized with.
      active = nodeCount <= maxNodes;
      return force;
    },
  });
};

/**
 * d3's link force, with a share of its strength and a rest length per link when the runtime
 * carries them (#116: a tree or containment link holds at full strength and its own length, a
 * cross-link leans with a small share). Without them it is d3's plain link force, as before.
 *
 * `strength` and `distance` stay the force's own values: setting one (an in-place pipeline edit,
 * see `updateMutableForceParams`) re-applies the per-link shares instead of flattening them to
 * one value. d3 reads the accessors once per (re)initialize, so a tick costs the same either way.
 */
const createLinkForce = (params: LinkForceParams, ctx: ForceRuntimeContext) => {
  const link = forceLink<SimulationNode, SimulationLink>((ctx.links ?? []) as SimulationLink[]).id(
    ctx.getNodeId ?? ((n) => String(n?.id ?? "")),
  );
  const shareOf = ctx.getLinkStrengthShare;
  const restOf = ctx.getLinkDistance;
  if (!shareOf && !restOf) return link.strength(params.strength).distance(params.distance);

  let strength = params.strength;
  let distance = params.distance;
  const applyStrength = () => link.strength(shareOf ? (d) => strength * shareOf(d) : strength);
  const applyDistance = () => link.distance(restOf ? (d) => restOf(d) ?? distance : distance);
  applyStrength();
  applyDistance();

  const force = (alpha: number) => (link as unknown as (alpha: number) => void)(alpha);
  const initializeLink = link.initialize as ((nodes: SimulationNode[], ...rest: unknown[]) => void) | undefined;
  return Object.assign(force, {
    initialize: (nodes: SimulationNode[], ...rest: unknown[]) => initializeLink?.call(link, nodes, ...rest),
    strength: (...value: [] | [number]) => {
      if (value.length === 0) return strength;
      strength = value[0];
      applyStrength();
      return force;
    },
    distance: (...value: [] | [number]) => {
      if (value.length === 0) return distance;
      distance = value[0];
      applyDistance();
      return force;
    },
  });
};

/** Room kept around a dot sized by a count (#276), beyond its own radius. */
const COUNTED_DOT_GAP = 3;

/**
 * A node's collide radius: the base times its scale, and with `dotFloor` never less than that many times its dot.
 * A dot drawn by a count (`counted`, its scale; #276) keeps its own radius and a gap: salience never boosts it.
 */
export const collideRadiusOf = (
  params: Pick<CollideForceParams, "radiusBase" | "dotFloor">,
  nodeScale: number,
  links: number,
  counted = 0,
): number => {
  const base = nodeScale * params.radiusBase;
  if (counted > 0) return Math.max(base, NODE_GEOMETRY_RADIUS * counted + COUNTED_DOT_GAP);
  return params.dotFloor ? Math.max(base, params.dotFloor * nodeDotRadius(links)) : base;
};

export const createWorkerForceRegistry = (): ForceRegistry => {
  const registry = new Map<ForceType, ForceDefinition>();

  registry.set(D3_FORCE_TYPES.LINK, {
    createForce: (params: LinkForceParams, ctx) => createLinkForce(params, ctx),
  } as ForceDefinition);

  registry.set(D3_FORCE_TYPES.CHARGE, {
    createForce: (params: BoundedChargeForceParams) => createBoundedCharge(params),
  } as ForceDefinition);

  registry.set(D3_FORCE_TYPES.CENTER, {
    createForce: (params: AxisForceParams) =>
      forceCenter<SimulationNode>().strength(params.strength),
  } as ForceDefinition);

  // d3's collide on a uniform grid (`gridCollideForce.ts`): d3-force-3d's octree walk allocated
  // per visited cell and held a 35k-node Tree tick at 160 ms.
  registry.set(D3_FORCE_TYPES.COLLIDE, {
    createForce: (params: CollideForceParams, ctx) =>
      createGridCollideForce<SimulationNode>()
        .radius((node) => {
          const { edgeCount, countScale } = node as { edgeCount?: number; countScale?: number };
          return collideRadiusOf(params, ctx.getNodeScale?.(node) ?? 1, edgeCount ?? 0, countScale);
        })
        .strength(params.strength)
        .iterations(params.iterations),
  } as ForceDefinition);

  registry.set(D3_FORCE_TYPES.RADIAL, {
    createForce: (params: RadialForceParams) =>
      forceRadial<SimulationNode>(params.radius, 0, 0, 0).strength(params.strength),
  } as ForceDefinition);

  registry.set(D3_FORCE_TYPES.X, {
    createForce: (params: AxisForceParams, ctx) =>
      forceX<SimulationNode>((node) => ctx.getClusterTarget?.("x", node) ?? 0).strength(params.strength),
  } as ForceDefinition);

  registry.set(D3_FORCE_TYPES.Y, {
    createForce: (params: AxisForceParams, ctx) =>
      forceY<SimulationNode>((node) => ctx.getClusterTarget?.("y", node) ?? 0).strength(params.strength),
  } as ForceDefinition);

  registry.set(D3_FORCE_TYPES.Z, {
    createForce: (params: AxisForceParams, ctx) =>
      forceZ<SimulationNode>((node) => ctx.getClusterTarget?.("z", node) ?? 0).strength(params.strength),
  } as ForceDefinition);

  registry.set(FORCE_TYPES.GRAVITY_SINKS, {
    createForce: (params: GravitySinksParams, ctx) =>
      createGravityFieldForce({
        ...params,
        sinks: resolveGravitySinks(params, ctx),
        getNodeInfluence01: ctx.gravity?.getNodeInfluence01 ?? (() => 1),
        getNodeId: ctx.getNodeId ?? ((node: SimulationNode) => String(node.id)),
      }),
  } as ForceDefinition);

  registry.set(FORCE_TYPES.SEMANTIC_SHELL_FIELD, {
    createForce: (params: SemanticShellFieldParams, ctx) =>
      createSemanticShellFieldForce({
        sinks: resolveSemanticSinks(params, ctx),
        mapping: params.mapping,
        getNodeInfluenceSigned: ctx.semantic?.getNodeInfluenceSigned ?? (() => 0),
        getNodesInfluencedBySink: ctx.semantic?.getNodesInfluencedBySink,
        getNodeId: ctx.getNodeId ?? ((node: SimulationNode) => String(node.id)),
        frame: ctx.frame ?? null,
      }),
  } as ForceDefinition);

  // originAlign: camera snapshot is baked into params by the main-thread plan
  // controller before the spec is forwarded to the worker. The origin lies on
  // the projection plane, so the plane constraint owns any flattening.
  registry.set(FORCE_TYPES.ORIGIN_ALIGN, {
    createForce: (params) =>
      createOriginAlignmentForce({
        ...(params as Parameters<typeof createOriginAlignmentForce>[0] ?? {}),
      }),
  } as ForceDefinition);

  registry.set(FORCE_TYPES.LOCAL_QUERY_TUGS, {
    createForce: (params, ctx) =>
      createLocalQueryTugForce({
        ...(params as Parameters<typeof createLocalQueryTugForce>[0] ?? {}),
        getNodeId: (node) =>
          ctx.getNodeId
            ? ctx.getNodeId(
                node as Parameters<NonNullable<ForceRuntimeContext["getNodeId"]>>[0]
              )
            : String(node.id ?? ""),
      }),
  } as ForceDefinition);

  return registry;
};
