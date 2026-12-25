import { forceSimulation } from "d3-force-3d";
import type { Simulation } from "d3-force-3d";
import type { Vector3Like } from "three";

import {
  FIXED_FREE_VALUE,
  HELD_CONSTRAINT_FLAG,
  NODE_STRIDE,
  type TransferableSimulationLayout,
} from "@/features/scene/graph/simulation/buffers/simulationBuffers";
import {
  applyForcePipeline,
  type ForceInstanceCache,
} from "@/features/scene/graph/simulation/domain/forceEngine/applyForcePipeline";
import { FORCE_TYPES } from "@/features/scene/graph/simulation/domain/forceEngine/forceTypes";
import type { ForceRegistry , ForceSpec , ForceRuntimeContext } from "@/features/scene/graph/simulation/domain/forceEngine/types";
import { computeStructureHeat } from "@/features/scene/graph/simulation/domain/reheatPolicy";
import {
  projectNodeOntoPlane,
  resolvePlaneConstraintDecay,
} from "@/features/scene/graph/simulation/forces/planeConstraintForce";
import type { SimulationLink, SimulationNode } from "@/features/scene/graph/simulation/state/simulationStore";
import { DEFAULT_WARM_REQUEST } from "@/features/scene/graph/simulation/state/simulationWarmState";
import {
  applyDepthOffsets,
  captureDepthOffsets,
} from "@/features/scene/graph/simulation/worker/d3Adapter/depthMemory";
import {
  applyLocalHeat,
  computeLocalHeat,
  decayLocalHeat,
  peakHeat,
  snapshotVelocities,
} from "@/features/scene/graph/simulation/worker/d3Adapter/localHeat";
import type {
  WorkerForceLayerSpec,
  WorkerProjectionFrame,
  WorkerReheat,
  WorkerRuntimeData,
} from "@/features/scene/graph/simulation/worker/workerMessages";
import {
  cancelScheduled,
  schedule,
  type TimerHandle,
} from "@/shared/lib/deterministicClock";

const createNodesFromLayout = (layout: TransferableSimulationLayout) =>
  // Nodes always seed with full 3D kinematics; the sim integrates in 3D and the
  // plane-projection post-pass flattens toward the frame, no destructive zeroing here.
  layout.nodeIds.map((id, index) => {
    const offset = index * NODE_STRIDE;
    const fx = layout.fixed[offset];
    const fy = layout.fixed[offset + 1];
    const fz = layout.fixed[offset + 2];
    return {
      id,
      label: id,
      originalIndex: index,
      x: layout.positions[offset],
      y: layout.positions[offset + 1],
      z: layout.positions[offset + 2],
      vx: layout.velocities[offset],
      vy: layout.velocities[offset + 1],
      vz: layout.velocities[offset + 2],
      fx: Number.isNaN(fx) ? undefined : fx,
      fy: Number.isNaN(fy) ? undefined : fy,
      fz: Number.isNaN(fz) ? undefined : fz,
      scale: layout.nodeMeta[offset],
      edgeCount: layout.nodeMeta[offset + 1],
      countScale: layout.nodeMeta[offset + 3],
    } as unknown as SimulationNode;
  });

/** A simulation node's index in the layout buffers (set by createNodesFromLayout). */
const layoutIndexOf = (node: object) => (node as { originalIndex: number }).originalIndex;

/** A simulation link's index in the layout's links (set by createLinksFromLayout); d3 rewrites `index`. */
const linkLayoutIndexOf = (link: object) => (link as { layoutIndex?: number }).layoutIndex ?? -1;

const computeEdgeActiveStatesSig = (states: Uint8Array): string => {
  let hash = 0;
  for (let i = 0; i < states.length; i++) {
    hash = ((hash * 31) + states[i]) | 0;
  }
  return `${states.length}:${hash >>> 0}`;
};

export class D3SimulationAdapter {
  private sim: Simulation<SimulationNode, SimulationLink> | null = null;
  private nodes: SimulationNode[] = [];
  private allNodes: SimulationNode[] = [];
  private nodeIndexById = new Map<string, number>();
  private allLinks: SimulationLink[] = [];
  private links: SimulationLink[] = [];
  private lastEdgeActiveStatesSig = '';
  private lastAppliedForceIds = new Set<string>();
  private forceCache: ForceInstanceCache = new Map();
  private clusterKickId: TimerHandle | null = null;
  // Retained as a mode mirror only; the integrator always runs 3D and the plane
  // constraint flattens, this no longer gates any z/vz/fz zeroing.
  private dimensionality: 2 | 3 = 3;
  private semanticInfluencesCache = new Map<string, string[]>();
  private lastRuntimeData: WorkerRuntimeData | null = null;
  // Plane-projection frame: normal is derived once on the main thread and
  // arrives via the runtime uniform; the post-pass in `tick` reuses it.
  private projectionNormal: Vector3Like | null = null;
  private projectionOrigin: Vector3Like = { x: 0, y: 0, z: 0 };
  private projectionFrameEpoch = -1;
  private projectionFrameChangedAt = 0;
  // Depth memory: signed normal offsets snapshotted before flattening, re-applied on
  // 3D re-entry for a lossless round trip. Survives dispose() since a dimensionality
  // toggle rebuilds topology between the two frame syncs; replaced whole each activation.
  private depthOffsets: Map<string, number> | null = null;
  private depthOffsetNormal: Vector3Like = { x: 0, y: 0, z: 1 };
  private depthOffsetOrigin: Vector3Like = { x: 0, y: 0, z: 0 };
  // Local drag heat (#67, see localHeat.ts): per-node effective alpha around
  // the dragged node(s), null when no drag is heating the scene. While the
  // drag is held it stays put; once released it decays each tick.
  private layoutLinks: Uint32Array = new Uint32Array(0);
  private localHeat: Float32Array | null = null;
  private localHeatReleased = false;
  private localHeatV0: Float64Array = new Float64Array(0);
  // Held nodes (#109, `HELD_CONSTRAINT_FLAG`): 1 by layout index for a node a
  // drag let go of, which no force moves. Set by the constraints channel.
  private held: Uint8Array = new Uint8Array(0);
  private heldCount = 0;

  public initialize(
    layout: TransferableSimulationLayout,
    dimensionality: 2 | 3,
    initial: { alpha: number; alphaTarget: number },
  ) {
    this.dispose();
    this.dimensionality = dimensionality;
    this.layoutLinks = layout.links.slice(0, layout.linkCount * 2);
    this.localHeat = null;
    this.localHeatReleased = false;
    this.nodeIndexById = new Map(layout.nodeIds.map((id, index) => [id, index]));
    this.allNodes = createNodesFromLayout(layout);
    // A rebuild keeps the nodes a drag let go of held from its first tick.
    this.readHeld(layout.fixed);
    this.nodes = this.allNodes;
    this.allLinks = this.createLinksFromLayout(layout);
    this.links = this.allLinks;
    this.lastEdgeActiveStatesSig = '';
    this.lastAppliedForceIds = new Set();
    this.forceCache = new Map();
    this.semanticInfluencesCache = new Map();
    this.lastRuntimeData = null;
    // The integrator always runs 3D, even when a frame is active; flattening is
    // the sole job of the plane-projection post-pass keyed off the frame uniform.
    this.sim = forceSimulation<SimulationNode, SimulationLink>(this.nodes, 3)
      .alphaMin(0.005)
      .stop();
    // Alpha continuity across generations: a fresh d3 sim defaults to alpha 1,
    // which would reheat the whole scene on every topology rebuild.
    this.sim.alpha(initial.alpha);
    this.sim.alphaTarget(initial.alphaTarget);
  }

  public dispose() {
    this.sim?.stop();
    if (this.clusterKickId != null) {
      cancelScheduled(this.clusterKickId);
      this.clusterKickId = null;
    }
    this.sim = null;
    this.nodes = [];
    this.allNodes = [];
    this.allLinks = [];
    this.links = [];
    this.lastEdgeActiveStatesSig = '';
    this.nodeIndexById = new Map();
    this.lastAppliedForceIds = new Set();
    this.forceCache = new Map();
    this.projectionNormal = null;
    this.projectionFrameEpoch = -1;
    this.held = new Uint8Array(0);
    this.heldCount = 0;
  }

  public hasSimulation() {
    return this.sim !== null;
  }

  public nodeCount() {
    return this.allNodes.length;
  }

  /** Ids of the nodes currently participating in the simulation (active mask applied). */
  public activeNodeIds(): string[] {
    return this.nodes.map((node) => String(node.id));
  }

  public alpha() {
    return this.sim?.alpha() ?? 0;
  }

  public alphaMin() {
    return this.sim?.alphaMin() ?? 0;
  }

  public alphaTarget() {
    return this.sim?.alphaTarget() ?? 0;
  }

  public setAlpha(alpha: number, alphaTarget?: number) {
    if (!this.sim) return;
    this.sim.alpha(alpha);
    if (alphaTarget !== undefined) this.sim.alphaTarget(alphaTarget);
  }

  public setAlphaTarget(value: number) {
    this.sim?.alphaTarget(value);
  }

  public stop() {
    this.sim?.alphaTarget(0).stop();
    if (this.clusterKickId != null) {
      cancelScheduled(this.clusterKickId);
      this.clusterKickId = null;
    }
  }

  /**
   * Heats the neighbourhood of the dragged node indices (non-empty), or, with
   * an empty list, releases the current heat so it cools off tick by tick.
   */
  public setLocalHeatSources(indices: readonly number[]) {
    if (indices.length === 0) {
      if (this.localHeat) this.localHeatReleased = true;
      return;
    }
    this.localHeat = computeLocalHeat(this.allNodes.length, this.layoutLinks, indices);
    this.localHeatReleased = false;
  }

  public hasLocalHeat() {
    return this.localHeat !== null;
  }

  /** Sets the velocity of each listed node (flat xyz triples): a released
   *  drag carries the pointer's motion on as inertia. */
  public applyImpulse(indices: readonly number[], velocities: ArrayLike<number>) {
    indices.forEach((index, k) => {
      const node = this.allNodes[index];
      if (!node) return;
      node.vx = velocities[k * 3] ?? 0;
      node.vy = velocities[k * 3 + 1] ?? 0;
      node.vz = velocities[k * 3 + 2] ?? 0;
    });
  }

  private readHeld(fixed: Float32Array) {
    if (this.held.length !== this.allNodes.length) {
      this.held = new Uint8Array(this.allNodes.length);
    }
    let count = 0;
    for (let i = 0; i < this.allNodes.length; i += 1) {
      const isHeld = fixed[i * NODE_STRIDE + 3] === HELD_CONSTRAINT_FLAG ? 1 : 0;
      this.held[i] = isHeld;
      count += isHeld;
    }
    this.heldCount = count;
  }

  /**
   * One d3 tick, with the drag's local heat and the held nodes (#67, #109, see
   * `localHeat.ts`): d3 ticks at the hottest heat, then every other node's
   * step is scaled back down to the Scene's own alpha, so nothing outside the
   * drag's neighbourhood moves any more than it would without the drag.
   * Global alpha keeps its own course: it is put back after the tick.
   */
  private tickWithLocalHeat() {
    const sim = this.sim;
    if (!sim) return;
    const heat = this.localHeat;
    if (!heat && this.heldCount === 0) {
      sim.tick(1);
      return;
    }
    if (this.localHeatV0.length !== this.allNodes.length * 3) {
      this.localHeatV0 = new Float64Array(this.allNodes.length * 3);
    }
    // The alpha d3 would tick at: it moves alpha toward its target first.
    const alpha = Number(sim.alpha());
    const alphaTarget = Number(sim.alphaTarget());
    const ambient = alpha + (alphaTarget - alpha) * Number(sim.alphaDecay());
    // A Scene whose alpha is under d3's floor has stopped: the worker only
    // ticks for the drag, and nothing outside its neighbourhood may move.
    const sceneAlpha = heat && ambient < Number(sim.alphaMin()) ? 0 : ambient;
    const hot = heat ? Math.max(ambient, peakHeat(heat)) : ambient;
    // Only the nodes d3 ticks (`this.nodes`, the active subset); heat and the
    // snapshot are indexed by layout index.
    snapshotVelocities(this.nodes, this.localHeatV0, layoutIndexOf);
    if (hot > ambient) {
      // Hold d3 at `hot` for this tick, then put the Scene's own alpha back.
      sim.alpha(hot).alphaTarget(hot);
      sim.tick(1);
      sim.alpha(ambient).alphaTarget(alphaTarget);
    } else {
      sim.tick(1);
    }
    applyLocalHeat({
      nodes: this.nodes,
      heat,
      held: this.heldCount > 0 ? this.held : null,
      v0: this.localHeatV0,
      alpha: hot,
      ambient: sceneAlpha,
      retention: 1 - Number(sim.velocityDecay()),
      indexOf: layoutIndexOf,
    });
    if (heat && this.localHeatReleased && !decayLocalHeat(heat)) {
      this.localHeat = null;
      this.localHeatReleased = false;
    }
  }

  public tick(iterations = 1) {
    for (let iteration = 0; iteration < iterations; iteration += 1) {
      this.tickWithLocalHeat();
      const semanticForce = [...this.forceCache.values()].find(
        (entry) => entry.type === FORCE_TYPES.SEMANTIC_SHELL_FIELD,
      )?.force;
      semanticForce?.constrain?.();
    }
    // Plane-projection post-pass: the always-last, sole flattener. Applied once
    // per tick() call, not per integration iteration, since the soft-decay half-
    // life is tuned to one 60fps step; per-iteration would over-decay a tick(n).
    this.applyPlaneProjection();
  }

  private applyPlaneProjection() {
    const normal = this.projectionNormal;
    if (!normal) return;
    const decay = resolvePlaneConstraintDecay(
      performance.now() - this.projectionFrameChangedAt,
    );
    // Flatten ALL nodes, not just the active-masked `this.nodes`: inactive/masked
    // nodes still hold their pre-flatten normal offset and would float off the
    // plane at an oblique frame otherwise. Pins are still skipped.
    for (const node of this.allNodes) {
      if (!node) continue;
      // Respect pins: fixed nodes are never moved by the constraint.
      if (node.fx !== undefined || node.fy !== undefined || node.fz !== undefined) {
        continue;
      }
      projectNodeOntoPlane(node, normal, this.projectionOrigin, decay);
    }
  }

  private syncProjectionFrame(frame: WorkerProjectionFrame | null | undefined) {
    if (!frame) {
      // Deactivation (frame → no frame): re-apply remembered depth, then warm so
      // the forces settle the restored 3D layout. Keyed off `depthOffsets` since
      // it survives the topology rebuild, unlike `this.projectionNormal`.
      if (this.depthOffsets) {
        applyDepthOffsets(
          this.allNodes,
          this.depthOffsets,
          this.depthOffsetNormal,
          this.depthOffsetOrigin,
        );
        this.depthOffsets = null;
        this.warmForDepthRestore();
      }
      this.projectionNormal = null;
      this.projectionFrameEpoch = -1;
      return;
    }
    const nextNormal = { x: frame.normal[0], y: frame.normal[1], z: frame.normal[2] };
    const nextOrigin = { x: frame.origin[0], y: frame.origin[1], z: frame.origin[2] };
    // Activation (no frame → frame): snapshot each node's signed normal offset
    // before the constraint flattens (this capture runs before projectionNormal
    // is set, so it never sees an already-flattened z).
    const frameChanged =
      this.depthOffsetNormal.x !== nextNormal.x ||
      this.depthOffsetNormal.y !== nextNormal.y ||
      this.depthOffsetNormal.z !== nextNormal.z ||
      this.depthOffsetOrigin.x !== nextOrigin.x ||
      this.depthOffsetOrigin.y !== nextOrigin.y ||
      this.depthOffsetOrigin.z !== nextOrigin.z;
    if (!this.depthOffsets || frameChanged) {
      this.depthOffsets = captureDepthOffsets(this.allNodes, nextNormal, nextOrigin);
      this.depthOffsetNormal = nextNormal;
      this.depthOffsetOrigin = nextOrigin;
    }
    // Reset the soft-glide timer only when the frame actually changes.
    if (frame.epoch !== this.projectionFrameEpoch) {
      this.projectionFrameEpoch = frame.epoch;
      this.projectionFrameChangedAt = performance.now();
    }
    this.projectionNormal = nextNormal;
    this.projectionOrigin = nextOrigin;
  }

  /** Warms the sim after a depth restore with a raise-only alpha kick (never cools a
   *  hotter running sim); alphaTarget stays with applyForcePlan so it decays and settles. */
  private warmForDepthRestore() {
    if (!this.sim) return;
    this.sim.alpha(Math.max(Number(this.sim.alpha()), DEFAULT_WARM_REQUEST.alpha));
  }

  public applyConstraints(fixed: Float32Array) {
    for (let i = 0; i < this.allNodes.length; i += 1) {
      const offset = i * NODE_STRIDE;
      const fx = fixed[offset] ?? FIXED_FREE_VALUE;
      const fy = fixed[offset + 1] ?? FIXED_FREE_VALUE;
      const fz = fixed[offset + 2] ?? FIXED_FREE_VALUE;
      this.allNodes[i].fx = Number.isNaN(fx) ? undefined : fx;
      this.allNodes[i].fy = Number.isNaN(fy) ? undefined : fy;
      // fz honored in every dimensionality (no 2D free-z override).
      this.allNodes[i].fz = Number.isNaN(fz) ? undefined : fz;
    }
    this.readHeld(fixed);
  }

  public applyPositions(positions: Float32Array, velocities: Float32Array) {
    for (let i = 0; i < this.allNodes.length; i += 1) {
      const offset = i * NODE_STRIDE;
      this.allNodes[i].x = positions[offset];
      this.allNodes[i].y = positions[offset + 1];
      this.allNodes[i].z = positions[offset + 2];
      this.allNodes[i].vx = velocities[offset];
      this.allNodes[i].vy = velocities[offset + 1];
      this.allNodes[i].vz = velocities[offset + 2];
    }
  }

  public writePositions(target: Float32Array) {
    for (let i = 0; i < this.allNodes.length; i += 1) {
      const node = this.allNodes[i];
      const offset = i * NODE_STRIDE;
      target[offset] = node.x ?? 0;
      target[offset + 1] = node.y ?? 0;
      target[offset + 2] = node.z ?? 0;
      target[offset + 3] = 1;
    }
  }

  public writeVelocities(target: Float32Array) {
    for (let i = 0; i < this.allNodes.length; i += 1) {
      const node = this.allNodes[i];
      const offset = i * NODE_STRIDE;
      target[offset] = node.vx ?? 0;
      target[offset + 1] = node.vy ?? 0;
      target[offset + 2] = node.vz ?? 0;
      target[offset + 3] = 0;
    }
  }

  public applyForcePlan({
    specs,
    runtime,
    registry,
    runtimeSignature,
    topologyGeneration,
    reheat,
  }: {
    specs: readonly WorkerForceLayerSpec[];
    runtime: WorkerRuntimeData;
    registry: ForceRegistry;
    runtimeSignature: string;
    topologyGeneration: number;
    reheat: WorkerReheat;
  }) {
    if (!this.sim) return;
    const nextIds = new Set(specs.map((spec) => spec.id));
    this.lastAppliedForceIds.forEach((prevId) => {
      if (!nextIds.has(prevId)) {
        this.sim!.force(prevId, null);
      }
    });

    this.sim.velocityDecay(reheat.currentMode === "cluster" ? 0.35 : 0.4);
    applyForcePipeline(
      this.sim,
      specs as unknown as ForceSpec[],
      registry,
      this.buildCtx(runtime),
      this.forceCache,
      {
        runtimeSignature,
        topologyGeneration,
      },
    );
    this.lastAppliedForceIds = nextIds;

    if (!reheat.interactionActive && reheat.simulationWarmRequestCount === 0) {
      this.sim.alphaTarget(0);
    }
    this.applyReheat(reheat);
  }

  private createLinksFromLayout(layout: TransferableSimulationLayout) {
    const nextLinks: SimulationLink[] = [];
    for (let i = 0; i < layout.linkCount; i += 1) {
      const source = this.nodes[layout.links[i * 2]];
      const target = this.nodes[layout.links[i * 2 + 1]];
      if (!source || !target) continue;
      nextLinks.push({ source, target, layoutIndex: i } as unknown as SimulationLink);
    }
    return nextLinks;
  }

  private buildCtx(runtime: WorkerRuntimeData): ForceRuntimeContext {
    const { edgeActiveStates, nodeActiveStates, linkStrengths, linkDistances } = runtime;

    const nodeSig = nodeActiveStates ? computeEdgeActiveStatesSig(nodeActiveStates) : "all";
    const edgeSig = edgeActiveStates ? computeEdgeActiveStatesSig(edgeActiveStates) : "all";
    const combinedSig = `${nodeSig}:${edgeSig}`;

    if (combinedSig !== this.lastEdgeActiveStatesSig) {
      this.lastEdgeActiveStatesSig = combinedSig;

      // Nodes FIRST: an equal-count mask swap changes membership without
      // changing length, so the gate must be the signature, never the count.
      this.nodes = nodeActiveStates
        ? this.allNodes.filter((_, i) => nodeActiveStates[i] !== 0)
        : this.allNodes;
      this.sim?.nodes(this.nodes);

      // Links SECOND, filtered against the node set we just installed.
      let nextLinks = this.allLinks;
      if (edgeActiveStates) {
        nextLinks = nextLinks.filter((_, i) => edgeActiveStates[i] !== 0);
      }
      if (nodeActiveStates) {
        const activeNodeIds = new Set(this.nodes.map(n => String(n.id)));
        nextLinks = nextLinks.filter(link => {
          const sourceId = typeof link.source === "object" ? String((link.source as { id?: unknown }).id ?? "") : String(link.source);
          const targetId = typeof link.target === "object" ? String((link.target as { id?: unknown }).id ?? "") : String(link.target);
          return activeNodeIds.has(sourceId) && activeNodeIds.has(targetId);
        });
      }
      this.links = nextLinks;
    }

    if (runtime !== this.lastRuntimeData) {
      this.lastRuntimeData = runtime;
      this.semanticInfluencesCache = new Map();
    }

    // Refresh the plane-projection uniform; frame changes coincide with a full
    // topology rebuild, so buildCtx (run on every force-plan apply) reliably
    // observes the new frame.
    this.syncProjectionFrame(runtime.projectionFrame);

    return {
      dimensionality: runtime.dimensionality,
      // Frame-aware forces (semanticShellField) read this to keep shell targets
      // in-plane; `null` in 3D.
      frame: this.projectionNormal
        ? { normal: this.projectionNormal, origin: this.projectionOrigin }
        : null,
      links: this.links,
      getNodeId: (node) => String((node as { id?: unknown }).id ?? ""),
      getNodeScale: (node) => {
        const index = this.nodeIndexById.get(String((node as { id?: unknown }).id ?? "")) ?? -1;
        return index >= 0 ? runtime.nodeScales[index] ?? 1 : 1;
      },
      // Per-link shares and rest lengths (#116), read by the link force once, at creation.
      ...(linkStrengths
        ? {
            getLinkStrengthShare: (link) => {
              const index = linkLayoutIndexOf(link);
              return index >= 0 ? linkStrengths[index] ?? 1 : 1;
            },
          }
        : {}),
      ...(linkDistances
        ? {
            getLinkDistance: (link) => {
              const index = linkLayoutIndexOf(link);
              const rest = index >= 0 ? linkDistances[index] ?? 0 : 0;
              return rest > 0 ? rest : null;
            },
          }
        : {}),
      getClusterTarget: (axis, node) => {
        const index = this.nodeIndexById.get(String((node as { id?: unknown }).id ?? "")) ?? -1;
        if (index < 0) return 0;
        const offset = index * NODE_STRIDE;
        if (axis === "x") return runtime.clusterTargets[offset] ?? 0;
        if (axis === "y") return runtime.clusterTargets[offset + 1] ?? 0;
        return runtime.clusterTargets[offset + 2] ?? 0;
      },
      gravity: {
        getNodeInfluence01: () => 1,
      },
      semantic: {
        // Raw signed buffer read: value carries the sign (+ captured, − rejected).
        getNodeInfluenceSigned: (nodeId: string, sinkId: string) => {
          const index = this.nodeIndexById.get(nodeId) ?? -1;
          if (index < 0) return 0;
          return runtime.semanticInfluences[sinkId]?.[index] ?? 0;
        },
        getNodesInfluencedBySink: (sinkId: string) => {
          const influences = runtime.semanticInfluences[sinkId];
          if (!influences) return undefined;

          let cached = this.semanticInfluencesCache.get(sinkId);
          if (!cached) {
            cached = [];
            for (let i = 0; i < influences.length; i += 1) {
              // Captured list stays positive-only, rejections (< 0) are NOT members.
              if (influences[i] > 0) {
                const node = this.allNodes[i];
                if (node) {
                  cached.push(String((node as { id?: unknown }).id ?? ""));
                }
              }
            }
            this.semanticInfluencesCache.set(sinkId, cached);
          }
          return cached;
        },
      },
    };
  }

  private applyReheat(reheat: WorkerReheat) {
    if (!this.sim) return;
    if (reheat.structureChanged) {
      const heat = computeStructureHeat(reheat.structureDelta);
      this.sim.alpha(Math.max(Number(this.sim.alpha()), heat));
    } else if (reheat.pipelineChanged) {
      const currentAlpha = Number(this.sim.alpha());
      this.sim.alpha(
        reheat.pipelineShapeUnchanged
          ? reheat.currentMode === "cluster"
            ? 0.4
            : Math.max(currentAlpha, 0.12)
          : Math.max(currentAlpha, 0.05),
      );
    }

    if (
      reheat.interactionActive ||
      reheat.currentMode !== "cluster" ||
      (!reheat.pipelineChanged && !reheat.structureChanged) ||
      reheat.simulationWarmRequestCount > 0
    ) {
      return;
    }

    if (this.clusterKickId != null) cancelScheduled(this.clusterKickId);
    this.sim.alphaTarget(0.12);
    this.clusterKickId = schedule(() => {
      this.clusterKickId = null;
      this.sim?.alphaTarget(0);
    }, 420);
  }
}
