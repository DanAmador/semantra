import { useCallback, useEffect, useRef } from "react";
import { useShallow } from "zustand/react/shallow";

import type { FoldPlan } from "@/features/scene/derivation/fold/foldPlan";
import { useFoldPlanStore } from "@/features/scene/derivation/fold/foldPlanStore";
import { useGraphProjectionRuntime } from "@/features/scene/graph/runtime/GraphProjectionRuntime";
import {
  useSimulationStore,
  type SimulationLink,
  type SimulationNode,
} from "@/features/scene/graph/simulation/state";
import { clearTimeout, requestAnimationFrame } from "@/shared/lib/timers";
import { useSimulationConfigStore } from "@/shared/store";

const SIMULATION_REBUILD_DEBOUNCE_MS = 50;

interface PendingSimulationPayload {
  nodes: SimulationNode[];
  links: SimulationLink[];
}

export const shouldRecreateSimulationForNodes = ({
  nodes,
  hasSimulation,
  nodeLookup,
}: {
  nodes: SimulationNode[];
  hasSimulation: boolean;
  nodeLookup: ReadonlyMap<string, SimulationNode>;
}) => {
  if (!hasSimulation) return true;
  if (nodes.length !== nodeLookup.size) return true;

  const nextNodeIds = new Set(nodes.map((node) => String(node.id)));
  if (nextNodeIds.size !== nodeLookup.size) {
    return true;
  }

  for (const nodeId of nodeLookup.keys()) {
    if (!nextNodeIds.has(nodeId)) {
      return true;
    }
  }

  return false;
};

export const useSimulationRunner = () => {
  const { simulationCreate } = useSimulationStore(
    useShallow((state) => ({
      simulationCreate: state.simulationCreate,
    })),
  );
  const isDragActive = useSimulationConfigStore((state) => state.isDragActive);
  const dimensionalityEpoch = useSimulationConfigStore(
    (state) => state.dimensionalityEpoch,
  );
  const { projectionRef, simulationTopologyVersionRef, renderedEdgeTopologyVersionRef } =
    useGraphProjectionRuntime();
  const simulationTopologyVersion = simulationTopologyVersionRef.current;
  // The projection's MEMBERSHIP stamp (`structureVersion`; the ref's name is
  // historical). It is projection-local and bumps on every commit that adds or
  // removes a node or link, which is exactly what this runner checks
  // (`shouldRecreateSimulationForNodes` compares node sets).
  //
  // The topology stamp alone is not enough. It is copied from
  // `brain.topologyVersion`, often from inside graphology's synchronous event,
  // before the core has bumped its counter (`useNodeEdgeCount` writes
  // `edgeCount` from `nodeAdded`, and the projection commits on that write). So
  // it can repeat the previous value: the first node into a fresh scene is
  // stamped 0, the empty projection's own value, and a node shown again after
  // being hidden (`active` is a paint key and never bumps topology) repeats the
  // hide's stamp. With only that dependency the effect never re-ran, and the
  // node never entered the simulation: no positions, no framing, no Fit.
  const projectionStructureVersion = renderedEdgeTopologyVersionRef.current;
  const simulationTimeoutRef = useRef<number | null>(null);
  const pendingSimulationRef = useRef<PendingSimulationPayload | null>(null);

  const shouldRecreateSimulation = useCallback((nodes: SimulationNode[]) => {
    const { simulationLayout, nodeLookup } = useSimulationStore.getState();
    return shouldRecreateSimulationForNodes({
      nodes,
      hasSimulation: simulationLayout !== null,
      nodeLookup,
    });
  }, []);

  // The fold plan the simulation was last built for. A fold press keeps the node set (a hide is not
  // a removal), but it adds and takes away fold links, which the worker only gets from a rebuild,
  // and changes the size of the hubs the simulation's own node copies carry (ticket 044).
  const foldPlanRef = useRef<FoldPlan | null>(null);

  const queueSimulationRebuild = useCallback(
    (payload: PendingSimulationPayload) => {
      const foldPlan = useFoldPlanStore.getState().plan;
      if (!shouldRecreateSimulation(payload.nodes) && foldPlan === foldPlanRef.current) return;

      if (useSimulationConfigStore.getState().isDragActive) {
        pendingSimulationRef.current = payload;
        return;
      }

      pendingSimulationRef.current = null;
      foldPlanRef.current = foldPlan;
      simulationCreate(payload.nodes, payload.links);
    },
    [shouldRecreateSimulation, simulationCreate],
  );

  useEffect(() => {
    const { nodes } = projectionRef.current;
    if (
      nodes.length === 0 &&
      useSimulationStore.getState().simulationLayout === null
    ) {
      return;
    }

    if (simulationTimeoutRef.current !== null) {
      clearTimeout(simulationTimeoutRef.current);
    }

    simulationTimeoutRef.current = window.setTimeout(() => {
      // Re-read projection.current at fire time, not the effect's closure, so a node
      // added mid-debounce still enters the worker sim.
      const current = projectionRef.current;
      queueSimulationRebuild({ nodes: current.nodes, links: current.links });
      simulationTimeoutRef.current = null;
    }, SIMULATION_REBUILD_DEBOUNCE_MS);
  }, [projectionRef, simulationTopologyVersion, projectionStructureVersion, queueSimulationRebuild]);

  useEffect(() => {
    if (isDragActive || pendingSimulationRef.current === null) return;

    pendingSimulationRef.current = null;
    requestAnimationFrame(() => {
      // Replay from the current projection, not the payload parked at drag start, so
      // nodes added during the drag aren't dropped from the sim.
      const current = projectionRef.current;
      queueSimulationRebuild({ nodes: current.nodes, links: current.links });
    });
  }, [isDragActive, queueSimulationRebuild, projectionRef]);

  // Force a full simulation rebuild when dimensionality changes (bypasses topology check).
  useEffect(() => {
    const { nodes, links } = projectionRef.current;
    if (nodes.length === 0) return;
    simulationCreate(nodes, links);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `projectionRef` is one ref for good
  }, [dimensionalityEpoch, simulationCreate]);

  useEffect(() => {
    return () => {
      if (simulationTimeoutRef.current !== null) {
        clearTimeout(simulationTimeoutRef.current);
      }
    };
  }, []);
};
