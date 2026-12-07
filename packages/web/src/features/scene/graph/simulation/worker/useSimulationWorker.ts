/** Manages the physics simulation Worker's lifecycle: receives position updates and
 *  writes them into the render runtime's latest-position refs. */

import { useEffect, useRef } from "react";

import ModuleSimulationWorker from "./simulationWorker.ts?worker";
import InlineSimulationWorker from "./simulationWorker.ts?worker&inline";
import {
  globalWorkerHandleRef,
  lastKnownWorkerAlphaRef,
  type SimulationWorkerHandle,
} from "./workerHandle";
import type { WorkerOutbound } from "./workerMessages";

import { renderQueue } from "@/features/scene/canvas/render/renderQueue";
import { useGraphRenderRuntime } from "@/features/scene/graph/runtime/GraphRenderRuntime";
import { useSimulationStore } from "@/features/scene/graph/simulation/state";
import { useSimulationConfigStore } from "@/shared/store";

/** Returns a stable ref that holds the active Worker handle (or null). */
export const useSimulationWorker = (): React.MutableRefObject<SimulationWorkerHandle | null> => {
  const {
    latestSimulationGenerationRef,
    latestSimulationPositionsRef,
    latestSimulationSequenceRef,
  } = useGraphRenderRuntime();
  const handleRef = useRef<SimulationWorkerHandle | null>(null);
  const workerRef = useRef<Worker | null>(null);

  useEffect(() => {
    // Prod uses the inline (blob) worker so MSW's mock fetches (which hang on
    // worker-initiated requests) never fire; dev has MSW off so a plain module worker is fine.
    const worker = import.meta.env.PROD
      ? new InlineSimulationWorker()
      : new ModuleSimulationWorker();
    workerRef.current = worker;

    worker.onmessage = (e: MessageEvent<WorkerOutbound>) => {
      const msg = e.data;

      if (msg.type === "positions") {
        const { simulationLayout } = useSimulationStore.getState();
        if (!simulationLayout || simulationLayout.generation !== msg.generation) {
          worker.postMessage(
            { type: "releasePositions", generation: msg.generation, positions: msg.positions },
            [msg.positions.buffer],
          );
          worker.postMessage(
            { type: "releasePositions", generation: msg.generation, positions: msg.velocities },
            [msg.velocities.buffer],
          );
          return;
        }

        const previousPositions = latestSimulationPositionsRef.current;
        if (previousPositions && previousPositions.buffer.byteLength > 0) {
          worker.postMessage(
            {
              type: "releasePositions",
              generation: latestSimulationGenerationRef.current,
              positions: previousPositions,
            },
            [previousPositions.buffer],
          );
        }

        latestSimulationPositionsRef.current = msg.positions;
        latestSimulationGenerationRef.current = msg.generation;
        latestSimulationSequenceRef.current = msg.sequence;
        // Keep layout positions current so topology rebuilds seed from visual positions.
        if (simulationLayout.positions.length <= msg.positions.length) {
          simulationLayout.positions.set(
            msg.positions.subarray(0, simulationLayout.positions.length)
          );
        }
        if (simulationLayout.velocities.length <= msg.velocities.length) {
          simulationLayout.velocities.set(
            msg.velocities.subarray(0, simulationLayout.velocities.length)
          );
        }
        lastKnownWorkerAlphaRef.current = msg.alpha;
        // Velocities are only needed for the layout sync, return the buffer now.
        worker.postMessage(
          { type: "releasePositions", generation: msg.generation, positions: msg.velocities },
          [msg.velocities.buffer],
        );
        renderQueue.requestFrame("simulation-update");

        // Keep simulationInProgress in sync with alpha.
        const configStore = useSimulationConfigStore.getState();
        const alphaMin = 0.005;
        if (msg.alpha < alphaMin && configStore.simulationInProgress) {
          configStore.setSimulationInProgress(false);
        } else if (msg.alpha >= alphaMin && !configStore.simulationInProgress) {
          configStore.setSimulationInProgress(true);
        }
      } else if (msg.type === "settled") {
        useSimulationConfigStore.getState().setSimulationInProgress(false);
        renderQueue.requestFrame("simulation-settled");
      }
    };

    worker.onerror = (e) => {
      console.error("[SimulationWorker] Error:", e.message, e);
    };

    const handle: SimulationWorkerHandle = {
      post: (msg, transfer) => worker.postMessage(msg, transfer ?? []),
      terminate: () => {
        worker.terminate();
        workerRef.current = null;
        handleRef.current = null;
        globalWorkerHandleRef.current = null;
        lastKnownWorkerAlphaRef.current = 0.08;
      },
    };
    handleRef.current = handle;
    globalWorkerHandleRef.current = handle;

    return () => {
      worker.terminate();
      workerRef.current = null;
      handleRef.current = null;
      globalWorkerHandleRef.current = null;
      // Reset so a fresh worker doesn't seed initTopology from a stale high alpha
      // left by the previous worker.
      lastKnownWorkerAlphaRef.current = 0.08;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- mount/unmount-only worker lifecycle; the referenced values are stable refs, so the empty dep array is intentional.
  }, []);

  return handleRef;
};
