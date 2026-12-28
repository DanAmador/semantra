import {
  isRuntimeUnavailableForForcePlan,
  isStaleGeneration,
  isStaleRevision,
} from "./simulationUpdateEnvelope";
import type {
  WorkerInbound,
  WorkerOutbound,
  WorkerRuntimeData,
} from "./workerMessages";
import { createWorkerForceRegistry } from "./workerRegistry";
import { SIM_STEP_MS } from "./workerTiming";

import {
  NODE_STRIDE,
} from "@/features/scene/graph/simulation/buffers/simulationBuffers";
import { D3SimulationAdapter } from "@/features/scene/graph/simulation/worker/d3Adapter/d3SimulationAdapter";
import { clearTimeout, setTimeout } from "@/shared/lib/timers";

const PUBLISH_INTERVAL_MS = 1000 / 30;
const MAX_CATCH_UP_STEPS = 3;

const registry = createWorkerForceRegistry();
const adapter = new D3SimulationAdapter();

let activeGeneration = 0;
let sequence = 0;
let lastPublishAt = 0;
let positionPool: Float32Array[] = [];
let runtimeData: WorkerRuntimeData | null = null;
let activeForcePlanRevision = 0;
let activeRuntimeRevision = 0;
let activeConstraintRevision = 0;
let schedulerId: ReturnType<typeof setTimeout> | null = null;
let lastStepAt = 0;
let settledPosted = false;
let activeWarmRequestCount = 0;
let isPaused = false;
let lastInstrumentationAt = 0;
const counters = {
  physicsSteps: 0,
  publishes: 0,
  forcePlanUpdates: 0,
  runtimeBufferUpdates: 0,
  constraintUpdates: 0,
};

const isActiveGeneration = (generation: number) => generation === activeGeneration;
const isActiveEnvelope = (
  revisions: { generation: number },
) => !isStaleGeneration(revisions, activeGeneration);

const takePositionBuffer = (nodeCount: number) => {
  const requiredLength = nodeCount * NODE_STRIDE;
  const pooledIndex = positionPool.findIndex(
    (buffer) => buffer.length === requiredLength && buffer.buffer.byteLength > 0,
  );
  if (pooledIndex >= 0) {
    const [buffer] = positionPool.splice(pooledIndex, 1);
    return buffer;
  }
  return new Float32Array(requiredLength);
};

const postPositions = (force = false) => {
  if (!adapter.hasSimulation()) return;
  const now = performance.now();
  if (!force && now - lastPublishAt < PUBLISH_INTERVAL_MS) return;
  lastPublishAt = now;

  const positions = takePositionBuffer(adapter.nodeCount());
  const velocities = takePositionBuffer(adapter.nodeCount());
  adapter.writePositions(positions);
  adapter.writeVelocities(velocities);

  const msg: WorkerOutbound = {
    type: "positions",
    generation: activeGeneration,
    sequence: ++sequence,
    positions,
    velocities,
    alpha: adapter.alpha(),
    nodeCount: adapter.nodeCount(),
  };
  postMessage(msg, { transfer: [positions.buffer, velocities.buffer] });
  counters.publishes += 1;
};

const postInstrumentation = (now: number) => {
  if (!import.meta.env.DEV) return;
  if (now - lastInstrumentationAt < 1000) return;
  lastInstrumentationAt = now;
  postMessage({
    type: "instrumentation",
    generation: activeGeneration,
    counters: { ...counters },
  } satisfies WorkerOutbound);
  counters.physicsSteps = 0;
  counters.publishes = 0;
  counters.forcePlanUpdates = 0;
  counters.runtimeBufferUpdates = 0;
  counters.constraintUpdates = 0;
};

const clearScheduler = () => {
  if (schedulerId != null) {
    clearTimeout(schedulerId);
    schedulerId = null;
  }
  lastStepAt = 0;
};

const hasActivePhysics = () => {
  if (!adapter.hasSimulation()) return false;
  return (
    adapter.alpha() >= adapter.alphaMin() ||
    adapter.alphaTarget() > 0 ||
    activeWarmRequestCount > 0 ||
    adapter.hasLocalHeat()
  );
};

const postSettledOnce = () => {
  if (!adapter.hasSimulation() || settledPosted) return;
  settledPosted = true;
  postPositions(true);
  postMessage({ type: "settled", generation: activeGeneration } satisfies WorkerOutbound);
};

const runSchedulerStep = () => {
  schedulerId = null;
  if (!adapter.hasSimulation()) return;

  const now = performance.now();
  if (lastStepAt === 0) lastStepAt = now;
  const elapsed = now - lastStepAt;
  const steps = Math.min(
    MAX_CATCH_UP_STEPS,
    Math.max(1, Math.floor(elapsed / SIM_STEP_MS)),
  );
  lastStepAt += steps * SIM_STEP_MS;

  for (let i = 0; i < steps; i += 1) {
    adapter.tick(1);
    counters.physicsSteps += 1;
  }

  postPositions(false);
  postInstrumentation(now);

  if (hasActivePhysics()) {
    schedulerId = setTimeout(runSchedulerStep, SIM_STEP_MS);
  } else {
    postSettledOnce();
    clearScheduler();
  }
};

const ensureScheduler = () => {
  if (!adapter.hasSimulation() || schedulerId != null || isPaused) return;
  settledPosted = false;
  schedulerId = setTimeout(runSchedulerStep, 0);
};

const handleInitTopology = (
  msg: Extract<WorkerInbound, { type: "initTopology" }>,
) => {
  adapter.dispose();
  activeGeneration = msg.generation;
  sequence = 0;
  lastPublishAt = 0;
  positionPool = [];
  runtimeData = null;
  activeForcePlanRevision = 0;
  activeRuntimeRevision = 0;
  activeConstraintRevision = 0;
  activeWarmRequestCount = 0;
  isPaused = false;
  clearScheduler();
  adapter.initialize(msg.layout, msg.dimensionality, {
    alpha: msg.initialAlpha,
    alphaTarget: msg.initialAlphaTarget,
  });
  ensureScheduler();
};

const handleUpdateForceParams = (
  msg: Extract<WorkerInbound, { type: "updateForcePlan" }>,
) => {
  const { revisions, payload } = msg.envelope;
  if (!adapter.hasSimulation() || !isActiveEnvelope(revisions)) return;
  if (!runtimeData) return;
  if (isStaleRevision(revisions.forcePlan, activeForcePlanRevision)) return;
  if (isRuntimeUnavailableForForcePlan(revisions, activeRuntimeRevision)) return;
  activeForcePlanRevision = revisions.forcePlan;
  activeWarmRequestCount = payload.reheat.simulationWarmRequestCount;
  counters.forcePlanUpdates += 1;

  adapter.applyForcePlan({
    specs: payload.layers,
    runtime: runtimeData,
    registry,
    runtimeSignature: payload.runtimeSignature,
    topologyGeneration: payload.topologyGeneration,
    reheat: payload.reheat,
  });
  ensureScheduler();
};

const handleUpdateRuntimeBuffers = (
  msg: Extract<WorkerInbound, { type: "updateRuntimeBuffers" }>,
) => {
  const { revisions, payload } = msg.envelope;
  if (!isActiveEnvelope(revisions)) return;
  if (isStaleRevision(revisions.runtime, activeRuntimeRevision)) return;
  activeRuntimeRevision = revisions.runtime;
  runtimeData = payload.runtime;
  counters.runtimeBufferUpdates += 1;
};

const handleUpdateConstraints = (
  msg: Extract<WorkerInbound, { type: "updateConstraints" }>,
) => {
  const { revisions, payload } = msg.envelope;
  if (!isActiveEnvelope(revisions)) return;
  if (isStaleRevision(revisions.constraints, activeConstraintRevision)) return;
  activeConstraintRevision = revisions.constraints;
  adapter.applyConstraints(payload.fixed);
  counters.constraintUpdates += 1;
  // Do not force-publish here: during drag this fires at ~60fps and would
  // bypass the 30fps throttle, flooding the render lerp and causing stagger.
  ensureScheduler();
};

const handleUpdatePositions = (
  msg: Extract<WorkerInbound, { type: "updatePositions" }>,
) => {
  if (!adapter.hasSimulation() || !isActiveGeneration(msg.generation)) return;
  activeConstraintRevision = 0;
  adapter.applyPositions(msg.positions, msg.velocities);
  postPositions(true);
  ensureScheduler();
};

const handleReleasePositions = (
  msg: Extract<WorkerInbound, { type: "releasePositions" }>,
) => {
  if (!isActiveGeneration(msg.generation)) return;
  if (msg.positions.buffer.byteLength === 0) return;
  positionPool.push(msg.positions);
  if (positionPool.length > 4) positionPool = positionPool.slice(-4);
};

const handleStop = (generation: number) => {
  if (!adapter.hasSimulation() || !isActiveGeneration(generation)) return;
  adapter.stop();
  clearScheduler();
  postMessage({ type: "settled", generation: activeGeneration } satisfies WorkerOutbound);
};

const handlePause = (generation: number) => {
  if (!adapter.hasSimulation() || !isActiveGeneration(generation)) return;
  isPaused = true;
  clearScheduler();
};

const handleResume = (generation: number) => {
  if (!adapter.hasSimulation() || !isActiveGeneration(generation)) return;
  isPaused = false;
  ensureScheduler();
};

self.onmessage = (e: MessageEvent<WorkerInbound>) => {
  const msg = e.data;
  switch (msg.type) {
    case "initTopology":
      handleInitTopology(msg);
      break;
    case "updateForcePlan":
      handleUpdateForceParams(msg);
      break;
    case "updateRuntimeBuffers":
      handleUpdateRuntimeBuffers(msg);
      break;
    case "updateConstraints":
      handleUpdateConstraints(msg);
      break;
    case "updatePositions":
      handleUpdatePositions(msg);
      break;
    case "releasePositions":
      handleReleasePositions(msg);
      break;
    case "stop":
      handleStop(msg.generation);
      break;
    case "pause":
      handlePause(msg.generation);
      break;
    case "resume":
      handleResume(msg.generation);
      break;
    case "pulse":
      if (adapter.hasSimulation() && isActiveGeneration(msg.generation)) {
        adapter.setAlpha(msg.alpha, msg.alphaTarget);
        ensureScheduler();
      }
      break;
    case "localHeat":
      if (adapter.hasSimulation() && isActiveGeneration(msg.generation)) {
        adapter.setLocalHeatSources(msg.sourceIndices);
        ensureScheduler();
      }
      break;
    case "impulse":
      if (adapter.hasSimulation() && isActiveGeneration(msg.generation)) {
        adapter.applyImpulse(msg.indices, msg.velocities);
        ensureScheduler();
      }
      break;
    case "setAlphaTarget":
      if (adapter.hasSimulation() && isActiveGeneration(msg.generation)) {
        adapter.setAlphaTarget(msg.value);
        ensureScheduler();
      }
      break;
    case "warmRequests":
      // A force plan counts the warm requests too, but only when one is posted: a drag's
      // keep-alive is cooled after its last plan, and learning of it only there kept the worker
      // ticking forever (#185).
      if (isActiveGeneration(msg.generation)) {
        activeWarmRequestCount = msg.count;
        if (msg.count > 0) ensureScheduler();
      }
      break;
    default:
      break;
  }
};

export {};
