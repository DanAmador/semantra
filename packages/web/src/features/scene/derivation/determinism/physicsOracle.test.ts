/**
 * Physics determinism oracle (PX10).
 *
 * Extends the derivation determinism suite past painter inputs to the physics
 * half of `scene AND simulation = f(sources, queries)`:
 *
 *  1. **Plan oracle** — the force-frame plan is a pure function of
 *     (base specs, overlay layers, dimensionality, mode): identical inputs
 *     produce an identical plan, and every overlay-contributed force is
 *     reachable from the enumerable query set (PX8/PX9).
 *  2. **Seed oracle** — initial kinematics are a pure function of
 *     (nodes, previousKinematics): an expand → collapse → expand round trip
 *     replays to bit-identical seeds (PX2 precedence + PX6 hashed seeding).
 *  3. **F1/F3 mechanism guards** — the tug path resolves to zero global alpha
 *     (F1) and structure reheat scales with the delta (F3), keeping the
 *     root-cause map's fixes green.
 *
 * Ledger convention (graph-state-determinism-analysis.md §5): none of these
 * properties needs an `it.fails` marker — all hold after PX Waves 1–2.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import {
  clearLocalizedTugsForTest,
  enqueueLocalizedTug,
  LOCAL_QUERY_TUG_FORCE_ID,
  LOCAL_QUERY_TUG_OVERLAY_ID,
  SYSTEM_ATTRACT_TUG_QUERY_ID,
} from "@/features/scene/derivation/attractTugLowering";
import { getTransientQueries } from "@/features/scene/derivation/systemQueries";
import {
  createSimulationBufferLayout,
  type SimulationBufferLayout,
} from "@/features/scene/graph/simulation/buffers/simulationBuffers";
import type { ForcePipelineContribution } from "@/features/scene/graph/simulation/domain/forceEngine/contributions";
import { buildForceFramePlan } from "@/features/scene/graph/simulation/domain/pipelineUtils";
import {
  computeStructureHeat,
  STRUCTURE_HEAT_MAX,
} from "@/features/scene/graph/simulation/domain/reheatPolicy";
import type { SimulationNode } from "@/features/scene/graph/simulation/state";
import { initializeSimulationNodePositions } from "@/features/scene/graph/simulation/state/lifecycleActions";
import { resolveWarmPulse } from "@/features/scene/graph/simulation/state/simulationWarmState";
import { useSimulationConfigStore } from "@/shared/store";


const NODE_STRIDE = 4;

interface Kinematics {
  x?: number;
  y?: number;
  z?: number;
  vx?: number;
  vy?: number;
  vz?: number;
}

/** Read per-node kinematics back out of a built layout (worker-side view). */
const harvestKinematics = (
  layout: SimulationBufferLayout,
): Map<string, Kinematics> => {
  const out = new Map<string, Kinematics>();
  layout.nodeIds.forEach((nodeId, index) => {
    const offset = index * NODE_STRIDE;
    out.set(nodeId, {
      x: layout.positions[offset],
      y: layout.positions[offset + 1],
      z: layout.positions[offset + 2],
      vx: layout.velocities[offset],
      vy: layout.velocities[offset + 1],
      vz: layout.velocities[offset + 2],
    });
  });
  return out;
};

/** The production seed path: initialize node kinematics, then build the layout. */
const runSeedPipeline = (
  ids: readonly string[],
  previousKinematicsByNodeId: ReadonlyMap<string, Kinematics>,
  generation: number,
): SimulationBufferLayout => {
  const nodes = ids.map((id) => ({ id })) as unknown as SimulationNode[];
  initializeSimulationNodePositions({
    nodes,
    previousKinematicsByNodeId,
    layoutMode: "force",
    forceSpecs: [],
  });
  return createSimulationBufferLayout({
    nodes,
    links: [],
    generation,
    dimensionality: 3,
  });
};

const planInputs = (
  overlayContributions: readonly ForcePipelineContribution[],
) => ({
  forceSpecsEpoch: 1,
  forceOverlaysEpoch: 1,
  constraintsEpoch: 0,
  previousPipelineEpoch: 0,
  previousPipelineSignature: "",
  structureChanged: false,
  baseSpecsFromStore: [],
  overlayContributions,
  suppressDefaultPipeline: false,
  currentMode: "force",
  currentDragActive: false,
  currentSinkDragActive: false,
  simulationWarmRequestCount: 0,
  resolvedLinks: [],
  clusterNodePositions: new Map(),
  semanticEnabled: false,
  semanticInfluenceBySink: new Map(),
  nodeScalesRef: { current: new Map<string, number>() },
  dimensionality: 3 as const,
  projectionFrame: null,
  projectionFrameEpoch: 0,
});

describe("physics determinism oracle (PX10)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(1000);
    clearLocalizedTugsForTest();
  });

  afterEach(() => {
    clearLocalizedTugsForTest();
    vi.useRealTimers();
  });

  describe("plan oracle", () => {
    it("identical inputs build an identical force plan", () => {
      enqueueLocalizedTug({
        id: "oracle-tug",
        targetNodeId: "hub",
        nodeIds: ["leaf-a", "leaf-b"],
        direction: "in",
        durationMs: 260,
        startedAt: Date.now(),
        strength01: 0.78,
        damping01: 0.62,
        radius01: 0,
      });
      const overlays = useSimulationConfigStore
        .getState()
        .getActiveForceOverlayContributions();

      const planA = buildForceFramePlan(planInputs(overlays));
      const planB = buildForceFramePlan(planInputs(overlays));

      expect(planA.mergedSpecs).toEqual(planB.mergedSpecs);
      expect([...planA.nextForceIds]).toEqual([...planB.nextForceIds]);
      expect(planA.pipelineDiff.nextPipelineSignature).toBe(
        planB.pipelineDiff.nextPipelineSignature,
      );
    });

    it("every overlay-contributed force is reachable from the enumerable query set", () => {
      enqueueLocalizedTug({
        id: "oracle-tug",
        targetNodeId: "hub",
        nodeIds: ["leaf-a"],
        direction: "in",
        durationMs: 260,
        startedAt: Date.now(),
        strength01: 0.78,
        damping01: 0.62,
        radius01: 0,
      });

      // The plan carries the tug force…
      const overlays = useSimulationConfigStore
        .getState()
        .getActiveForceOverlayContributions();
      const plan = buildForceFramePlan(planInputs(overlays));
      expect(plan.nextForceIds.has(LOCAL_QUERY_TUG_FORCE_ID)).toBe(true);

      // …its layer cites the witness query (queryResult scope, PX9)…
      const layer = useSimulationConfigStore
        .getState()
        .describeForceLayers()
        .find((l) => l.id === LOCAL_QUERY_TUG_OVERLAY_ID);
      expect(layer?.scope).toEqual({
        kind: "queryResult",
        queryId: SYSTEM_ATTRACT_TUG_QUERY_ID,
      });

      // …and that query is present in the frame's enumerable transient set,
      // resolving exactly the tugged node ids.
      const brain = createGraphologyBrain();
      const witness = getTransientQueries(brain).find(
        (entry) => entry.query.id === SYSTEM_ATTRACT_TUG_QUERY_ID,
      );
      expect(witness).toBeDefined();
      expect(witness?.binding.action).toBe("attract");
      const source = witness?.query.producer;
      expect(source).toMatchObject({
        kind: "pipeline",
        source: { kind: "byId" },
      });
      const ids =
        source?.kind === "pipeline" && source.source.kind === "byId"
          ? [...source.source.ids].sort()
          : [];
      expect(ids).toEqual(["hub", "leaf-a"]);
    });

    it("with no active tug, neither the layer contribution nor the witness exists", () => {
      const overlays = useSimulationConfigStore
        .getState()
        .getActiveForceOverlayContributions();
      const plan = buildForceFramePlan(planInputs(overlays));
      expect(plan.nextForceIds.has(LOCAL_QUERY_TUG_FORCE_ID)).toBe(false);

      const brain = createGraphologyBrain();
      const witness = getTransientQueries(brain).find(
        (entry) => entry.query.id === SYSTEM_ATTRACT_TUG_QUERY_ID,
      );
      expect(witness).toBeUndefined();
    });
  });

  describe("seed oracle", () => {
    it("expand → collapse → expand replays to bit-identical seeds", () => {
      const runRoundTrip = (): SimulationBufferLayout => {
        // Expand: hub + leaves, nothing live yet.
        const expanded = runSeedPipeline(["hub", "leaf-1", "leaf-2"], new Map(), 1);
        // Collapse: leaves leave; hub carries its live kinematics forward.
        const collapsed = runSeedPipeline(["hub"], harvestKinematics(expanded), 2);
        // Expand again: hub live, leaves re-seed.
        return runSeedPipeline(
          ["hub", "leaf-1", "leaf-2"],
          harvestKinematics(collapsed),
          3,
        );
      };

      const first = runRoundTrip();
      const second = runRoundTrip();

      expect(Array.from(first.positions)).toEqual(Array.from(second.positions));
      expect(Array.from(first.velocities)).toEqual(Array.from(second.velocities));
      expect(first.nodeIds).toEqual(second.nodeIds);
    });

    it("surviving nodes keep live kinematics across a rebuild (F2/F4 stay dead)", () => {
      const previous = new Map<string, Kinematics>([
        ["hub", { x: 10, y: 20, z: 30, vx: 1, vy: -2, vz: 0.5 }],
      ]);
      const layout = runSeedPipeline(["hub", "leaf-1"], previous, 1);
      const kinematics = harvestKinematics(layout);

      // Live layout kinematics win for the survivor (PX2 precedence)…
      expect(kinematics.get("hub")).toEqual({
        x: 10,
        y: 20,
        z: 30,
        vx: 1,
        vy: -2,
        vz: 0.5,
      });
      // …and the layout carries velocities, not just positions (F4).
      const leaf = kinematics.get("leaf-1");
      expect(leaf?.vx).not.toBeUndefined();
    });
  });

  describe("mechanism guards (root-cause map F1/F3)", () => {
    it("F1: the tug path resolves to zero global alpha", () => {
      enqueueLocalizedTug({
        id: "f1-tug",
        targetNodeId: "hub",
        nodeIds: ["leaf-a"],
        direction: "in",
        durationMs: 260,
        startedAt: Date.now(),
        strength01: 0.78,
        damping01: 0.62,
        radius01: 0,
      });
      const pulse = resolveWarmPulse(
        useSimulationConfigStore.getState().simulationWarmRequests,
      );
      expect(pulse.alpha).toBe(0);
    });

    it("F3: a 3-leaf collapse on a 2000-node scene stays near minimum heat", () => {
      const heat = computeStructureHeat({ added: 0, removed: 3, total: 2000 });
      expect(heat).toBeLessThan(0.11);
      // Conservative fallback and large deltas still reheat fully.
      expect(computeStructureHeat(undefined)).toBe(STRUCTURE_HEAT_MAX);
      expect(
        computeStructureHeat({ added: 400, removed: 300, total: 1000 }),
      ).toBe(STRUCTURE_HEAT_MAX);
    });
  });
});
