import type { MutableRefObject } from "react";
import type { Camera, Raycaster, WebGLRenderer } from "three";

import type { SimulationNode } from "@/entities/brain/model/graphologyBrain.types";
import { useGraphStore, useHoverStore } from "@/entities/brain/store";
import { upsertQueryAction } from "@/entities/query/command/actionBindingCommands";
import { selectActionBindings } from "@/entities/query/model/actionBindingSelectors";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { createPathLabelController } from "@/features/interaction/domains/pathLabelController";
import { CameraFocusHandler } from "@/features/interaction/handlers/CameraFocusHandler";
import { ContextMenuHandler } from "@/features/interaction/handlers/ContextMenuHandler";
import { ExploreHandler } from "@/features/interaction/handlers/ExploreHandler";
import { FoldEchoHandler } from "@/features/interaction/handlers/FoldEchoHandler";
import { GraphReorderHandler } from "@/features/interaction/handlers/GraphReorderHandler";
import { GroupSelectHandler } from "@/features/interaction/handlers/GroupSelectHandler";
import { HoverHandler } from "@/features/interaction/handlers/HoverHandler";
import { createMarqueeSelectHandler } from "@/features/interaction/handlers/MarqueeSelectHandler";
import { NodeDragHandler } from "@/features/interaction/handlers/NodeDragHandler";
import { PathGestureHandler } from "@/features/interaction/handlers/PathGestureHandler";
import { PathLabelHandler } from "@/features/interaction/handlers/PathLabelHandler";
import { SelectionClearHandler } from "@/features/interaction/handlers/SelectionClearHandler";
import { SelectionHandler } from "@/features/interaction/handlers/SelectionHandler";
import { SinkDragHandler } from "@/features/interaction/handlers/SinkDragHandler";
import { SinkSelectionHandler } from "@/features/interaction/handlers/SinkSelectionHandler";
import { openNoteOnModClick } from "@/features/host-vault/vaultNodeAction";
import { expandHub, expandHubByClick } from "@/features/interaction/lib/groupFold";
import {
  getActiveSelectedIds,
  getSelectedNodeIds,
} from "@/features/interaction/state/selectedIds";
import {
  clearSelection,
  selectEdge,
  selectNode,
} from "@/features/interaction/state/selectionActions";
import { useSinkSelectionStore } from "@/features/interaction/state/sinkSelectionStore";
import { readFramingInsets } from "@/features/scene/camera/freeAreaFraming";
import type { SemanticShellFieldParams } from "@/features/scene/graph/simulation/domain/forceEngine/forceParams";
import type { AttributeAccumulator } from "@/features/scene/graph/view/Graph/Coordinator/AttributeAccumulator";
import type { NodeGpuPool } from "@/features/scene/graph/view/Graph/Nodes/NodeGpuPool";
import { useTerritoryHoverStore } from "@/features/scene/graph/view/Graph/Territories/territoryHoverStore";
import { SEMANTIC_SINK_SPEC_ID } from "@/features/scene/ui/semanticSinkInteractions";
import { prefersReducedMotion } from "@/shared/lib/motion";
import type { SinkLike } from "@/shared/lib/sinks";
import { useSimulationConfigStore } from "@/shared/store";
import { useCameraControlsStore } from "@/shared/store/cameraControlsStore";
import { useCameraDirectorStore } from "@/shared/store/cameraDirectorStore";
import type { SimulationWarmRequest } from "@/shared/types/simulation";

interface HandlerDependencies {
  camera: Camera;
  raycaster: Raycaster;
  gl: WebGLRenderer;
  nodeLookupRef: MutableRefObject<Map<string, SimulationNode>>;
  nodeGpuPoolRef: MutableRefObject<NodeGpuPool>;
  accumulatorRef: MutableRefObject<AttributeAccumulator>;
  stateRefs: {
    cameraControlsActiveRef: MutableRefObject<boolean>;
    isDragActiveRef: MutableRefObject<boolean>;
    simulationInProgressRef: MutableRefObject<boolean>;
    sinkSelectionRef: MutableRefObject<{
      selectedSink: ReturnType<typeof useSinkSelectionStore.getState>["selectedSink"];
      isEditing: boolean;
    }>;
  };
}

export const createInteractionHandlers = (deps: HandlerDependencies) => {
  const canInteract = () => {
    return (
      !deps.stateRefs.cameraControlsActiveRef.current &&
      !deps.stateRefs.isDragActiveRef.current
    );
  };

  const canStartDrag = () => !deps.stateRefs.isDragActiveRef.current;

  const canContextMenuInteract = () => !deps.stateRefs.isDragActiveRef.current;

  const pathLabelController = createPathLabelController({
    getPathNodeIds: () => new Set(),
    setLegibilityEnabled: () => {},
    isSimulationActive: () => deps.stateRefs.simulationInProgressRef.current,
    setForceOverlayEnabled: (id: string, enabled: boolean) =>
      useSimulationConfigStore.getState().setForceOverlayEnabled(id, enabled),
    warmSimulation: (
      reason: string,
      options?: Partial<SimulationWarmRequest>
    ) => useSimulationConfigStore.getState().warmSimulation(reason, options),
    coolSimulation: (reason: string) =>
      useSimulationConfigStore.getState().coolSimulation(reason),
  });

  const createSinkDragHandler = (config: {
    responderId: string;
    targetType: "gravitySink" | "semanticSink";
    specId: "gravitySinks" | "semanticSinks";
  }) =>
    new SinkDragHandler(
      canStartDrag,
      {
        beginSinkDrag: () => useSimulationConfigStore.getState().beginSinkDrag(),
        endSinkDrag: () => {
          useSimulationConfigStore.getState().endSinkDrag();
          // Push final positions back to the query store attract bindings!
          const sinks = (useSimulationConfigStore.getState().getForceSpecById(SEMANTIC_SINK_SPEC_ID)?.params?.sinks ?? []) as readonly SinkLike[];
          const queries = useNamedQueryStore.getState().queries;
          const bindings = selectActionBindings(queries);
          for (const sink of sinks) {
            const binding = bindings.find((b) => b.queryId === sink.id && b.action === "attract");
            if (binding && sink.position) {
              upsertQueryAction({
                ...binding,
                params: {
                  ...binding.params,
                  position: { x: sink.position.x, y: sink.position.y, z: sink.position.z },
                },
              });
            }
          }
        },
        warmSimulation: (
          reason: string,
          options?: Partial<SimulationWarmRequest>
        ) => useSimulationConfigStore.getState().warmSimulation(reason, options),
        coolSimulation: (reason: string) =>
          useSimulationConfigStore.getState().coolSimulation(reason),
        patchSinkPositionById: (
          specId: string,
          sinkId: string,
          position: { x: number; y: number; z: number }
        ) =>
          useSimulationConfigStore
            .getState()
            .patchSinkPositionById(specId, sinkId, position),
        getSinkWorldPosition: (specId: string, sinkId: string) =>
          useSimulationConfigStore.getState().getSinkWorldPosition(specId, sinkId),
        isSinkActive: (specId: string, sinkId: string) => {
          if (specId === "semanticSinks") {
            const spec = useSimulationConfigStore.getState().getForceSpecById(specId);
            const params = (spec?.params ?? {}) as SemanticShellFieldParams;
            const sink = params.sinks?.find((s) => String(s?.id ?? "") === sinkId);
            const queryText = String(sink?.queryText ?? "").trim();
            return queryText.length >= 3;
          }
          return true;
        },
      },
      deps,
      config
    );

  return {
    // Registered FIRST (lowest order → evaluated before every other handler) so
    // that while armed it hard-consumes canvas drags before node-drag / camera;
    // not armed it no-ops in canHandle and the drag falls through untouched.
    marquee: createMarqueeSelectHandler(deps),

    // Ahead of every click handler: the second half of a double click that folded a Group does nothing.
    foldEcho: new FoldEchoHandler(),

    // Registered FIRST so it intercepts node/background clicks while a path
    // gesture is live, before SelectionHandler / SelectionClearHandler.
    pathGesture: new PathGestureHandler(canInteract),

    // Branch (a): claims the `explore` intent from a touch long-press
    // release-in-place. Node-only + explore-only, never interferes elsewhere.
    explore: new ExploreHandler(),

    hover: new HoverHandler(
      canInteract,
      () => ({ isDragActive: deps.stateRefs.isDragActiveRef.current }),
      () => ({
        setHoveredNode: (
          ids: string | Set<string> | null,
          mode: "add" | "remove" | "replace"
        ) => useHoverStore.getState().setHoveredNode(ids, mode),
      }),
      (nodeId: string) => deps.accumulatorRef.current.getNodeVisualState(nodeId)
    ),

    // Fly-to focus (F12/[1]): double-click, plus query-result and
    // timeline-block framing (task 09, dispatched via `resultFraming.ts` /
    // `sequencePlayer.ts`) — same intent, same handler.
    cameraFocus: new CameraFocusHandler({
      getDirector: () => useCameraDirectorStore.getState().director,
      getPosition: (nodeId: string) => deps.nodeGpuPoolRef.current.readPosition(nodeId),
      getAllNodeIds: () => deps.nodeLookupRef.current.keys(),
      setOrbitTarget: (target) => useCameraControlsStore.getState().setOrbitTarget(target),
      prefersReducedMotion,
      // The chrome as the shell measures it (#108), not an estimate.
      getFramingInsets: readFramingInsets,
    }),

    selection: new SelectionHandler(
      canInteract,
      () => ({
        selectNode: (id: string, mode: "add" | "remove" | "replace") =>
          selectNode(id, mode),
        selectEdge: (
          keys: string | Set<string> | string[],
          mode: "add" | "remove" | "replace"
        ) => selectEdge(keys, mode),
      }),
      // A click on a folded Group's hub opens it (046); a node that is no hub is left alone.
      (nodeId) => expandHub(useGraphStore.getState().brain, nodeId),
      // Cmd or Ctrl on a vault note opens it (obsidian-launch 317); elsewhere it collects, as Shift does.
      // A plain click on a hub in a host's pane opens it and selects nothing (obsidian-launch 320).
      (nodeId, modifiers) =>
        openNoteOnModClick(nodeId, modifiers) || expandHubByClick(useGraphStore.getState().brain, nodeId, modifiers)
    ),

    contextMenu: new ContextMenuHandler(canContextMenuInteract),

    nodeDrag: new NodeDragHandler(
      canStartDrag,
      () => getSelectedNodeIds(),
      {
        beginNodeDrag: (ids: Set<string>) =>
          useSimulationConfigStore.getState().beginNodeDrag(ids),
        updateNodeDragPositions: (positions) =>
          useSimulationConfigStore.getState().updateNodeDragPositions(positions),
        endNodeDrag: (options) => useSimulationConfigStore.getState().endNodeDrag(options),
        warmSimulation: (
          reason: string,
          options?: Partial<SimulationWarmRequest>
        ) => useSimulationConfigStore.getState().warmSimulation(reason, options),
        coolSimulation: (reason: string) =>
          useSimulationConfigStore.getState().coolSimulation(reason),
      },
      deps
    ),

    pathLabel: new PathLabelHandler(pathLabelController),

    // Ahead of selectionClear: a click inside a Group's territory selects the Group. A legend
    // row's pointing (`p:` keys) is not the cursor in the Scene, so it never counts.
    groupSelect: new GroupSelectHandler({
      pointedGroup: () => {
        const hover = useTerritoryHoverStore.getState().hover;
        return hover?.group && !hover.groupKey.startsWith("p:") ? hover.group : null;
      },
      getBrain: () => useGraphStore.getState().brain,
    }),

    selectionClear: new SelectionClearHandler(() => ({
      clearSelection: (target?: "nodes" | "edges" | "all") =>
        clearSelection(target),
      clearHovered: () => useHoverStore.getState().clearHovered(),
    })),

    reorder: new GraphReorderHandler(
      () => useGraphStore.getState().brain,
      // K1 fix round 2: reorder acts on the selection, so a hidden/inactive
      // sibling (kept selected on purpose) must not be included.
      () => getActiveSelectedIds(),
    ),

    sinkSelection: new SinkSelectionHandler(
      canInteract,
      () => ({
        selectedSink: deps.stateRefs.sinkSelectionRef.current.selectedSink,
        isEditing: deps.stateRefs.sinkSelectionRef.current.isEditing,
      }),
      () => ({
        selectSink: (
          target: { type: "gravitySink" | "semanticSink"; id: string } | null
        ) => useSinkSelectionStore.getState().selectSink(target),
        startEditing: () => useSinkSelectionStore.getState().startEditing(),
        stopEditing: () => useSinkSelectionStore.getState().stopEditing(),
      })
    ),

    gravitySinkDrag: createSinkDragHandler({
      responderId: "gravity-sink-drag",
      targetType: "gravitySink",
      specId: "gravitySinks",
    }),

    semanticSinkDrag: createSinkDragHandler({
      responderId: "semantic-sink-drag",
      targetType: "semanticSink",
      specId: "semanticSinks",
    }),
  };
};
