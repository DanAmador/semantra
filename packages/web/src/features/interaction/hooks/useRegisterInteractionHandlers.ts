import { useThree } from "@react-three/fiber";
import { useEffect, useRef, type MutableRefObject } from "react";

import type { SimulationNode } from "@/entities/brain/model/graphologyBrain.types";
import { createInteractionHandlers } from "@/features/interaction/createInteractionHandlers";
import { liveNodePositionRef } from "@/features/interaction/lib/liveNodePositionRef";
import { useInteractionHubStore } from "@/features/interaction/state/interactionHubStore";
import { useSinkSelectionStore } from "@/features/interaction/state/sinkSelectionStore";
import { useGraphVisualRuntime } from "@/features/scene/graph/runtime/GraphVisualRuntime";
import type { NodeGpuPool } from "@/features/scene/graph/view/Graph/Nodes/NodeGpuPool";
import { useSimulationConfigStore } from "@/shared/store";
import { useCameraControlsStore } from "@/shared/store/cameraControlsStore";

interface UseRegisterInteractionHandlersOptions {
  nodeLookupRef: MutableRefObject<Map<string, SimulationNode>>;
  nodeGpuPoolRef: MutableRefObject<NodeGpuPool>;
}

export const useRegisterInteractionHandlers = ({
  nodeLookupRef,
  nodeGpuPoolRef,
}: UseRegisterInteractionHandlersOptions) => {
  const camera = useThree((state) => state.camera);
  const raycaster = useThree((state) => state.raycaster);
  const gl = useThree((state) => state.gl);
  const { accumulatorRef } = useGraphVisualRuntime();
  const registerHandler = useInteractionHubStore(
    (state) => state.registerHandler,
  );
  const unregisterHandler = useInteractionHubStore(
    (state) => state.unregisterHandler,
  );
  const cameraControlsActiveRef = useRef(false);
  const isDragActiveRef = useRef(false);
  const simulationInProgressRef = useRef(false);
  const sinkSelectionRef = useRef({
    selectedSink: null as ReturnType<
      typeof useSinkSelectionStore.getState
    >["selectedSink"],
    isEditing: false,
  });

  useEffect(() => {
    const syncCameraControls = () => {
      cameraControlsActiveRef.current =
        useCameraControlsStore.getState().cameraControlsActive;
    };
    const syncSimulationConfig = () => {
      const state = useSimulationConfigStore.getState();
      isDragActiveRef.current = state.isDragActive;
      simulationInProgressRef.current = state.simulationInProgress;
    };
    const syncSinkSelection = () => {
      const state = useSinkSelectionStore.getState();
      sinkSelectionRef.current = {
        selectedSink: state.selectedSink,
        isEditing: state.isEditing,
      };
    };

    syncCameraControls();
    syncSimulationConfig();
    syncSinkSelection();

    // #69 arrow-key walk: the only imperative bridge to live GPU node
    // positions for keyboard-only code (`walkSelection.ts`) that has no R3F
    // context of its own. Set/cleared here because this hook already holds
    // `nodeGpuPoolRef` inside the R3F tree; see `liveNodePositionRef.ts`.
    liveNodePositionRef.current = (nodeId) => nodeGpuPoolRef.current.readPosition(nodeId);

    const unsubscribeCameraControls =
      useCameraControlsStore.subscribe(syncCameraControls);
    const unsubscribeSimulationConfig =
      useSimulationConfigStore.subscribe(syncSimulationConfig);
    const unsubscribeSinkSelection =
      useSinkSelectionStore.subscribe(syncSinkSelection);

    const handlers = createInteractionHandlers({
      camera,
      raycaster,
      gl,
      nodeLookupRef,
      nodeGpuPoolRef,
      accumulatorRef,
      stateRefs: {
        cameraControlsActiveRef,
        isDragActiveRef,
        simulationInProgressRef,
        sinkSelectionRef,
      },
    });

    Object.entries(handlers).forEach(([name, handler]) => {
      registerHandler(name, handler);
    });

    return () => {
      Object.keys(handlers).forEach((name) => {
        unregisterHandler(name);
      });

      handlers.nodeDrag.releaseNodes();
      handlers.gravitySinkDrag.release();
      handlers.semanticSinkDrag.release();
      handlers.marquee.release();
      unsubscribeCameraControls();
      unsubscribeSimulationConfig();
      unsubscribeSinkSelection();
      liveNodePositionRef.current = null;
    };
  }, [
    camera,
    gl,
    nodeLookupRef,
    nodeGpuPoolRef,
    raycaster,
    registerHandler,
    unregisterHandler,
    accumulatorRef,
  ]);
};
