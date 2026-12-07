import type { ThreeEvent } from "@react-three/fiber";
import { useCallback, useMemo, useRef } from "react";

import { usePointerAdapter } from "@/features/interaction/adapters/usePointerAdapter";
import { useInteractionLifecycle } from "@/features/interaction/hooks";
import type { InteractionTarget } from "@/features/interaction/intents";
import { useInteractionHubStore } from "@/features/interaction/state/interactionHubStore";
import {
  asPointerEvent,
  createNodeTarget,
} from "@/features/interaction/utils";
import { registerTap } from "@/features/interaction/utils/touchDoubleTap";
import type { SimulationNode } from "@/features/scene/graph/simulation/state";
import type { NodeGpuPool } from "@/features/scene/graph/view/Graph/Nodes/NodeGpuPool";

interface UseInstancedNodeInteractionHandlersArgs {
  nodeGpuPoolRef: React.MutableRefObject<NodeGpuPool>;
  nodeLookupRef: React.MutableRefObject<Map<string, SimulationNode>>;
}

type NodePointerEvent = ThreeEvent<PointerEvent>;
type NodeClickEvent = ThreeEvent<MouseEvent>;
type NodeInteractionEvent = NodePointerEvent | NodeClickEvent;

// Click/drag pointer handlers for the instanced node mesh. Hover is handled separately by GPU id-picking (useNodeGpuPicking, O(1) frame-accurate); this hook only keeps the pointer's target fresh via R3F's CPU raycast on press.
export const useInstancedNodeInteractionHandlers = ({
  nodeGpuPoolRef,
  nodeLookupRef,
}: UseInstancedNodeInteractionHandlersArgs) => {
  const lastEventTargetRef = useRef<InteractionTarget | null>(null);
  const activePointerTargetsRef = useRef<Map<number, InteractionTarget>>(new Map());

  const createTargetForSlot = useCallback(
    (slot: number) => {
      const nodeId = nodeGpuPoolRef.current.getNodeIdAtSlot(slot);
      if (!nodeId) return null;
      const node = nodeLookupRef.current.get(nodeId);
      if (!node) return null;

      const positions = nodeGpuPoolRef.current.positionData;
      const offset = slot * 4;
      if (positions.length >= offset + 3) {
        return createNodeTarget({
          ...node,
          x: positions[offset],
          y: positions[offset + 1],
          z: positions[offset + 2],
        });
      }
      return createNodeTarget(node);
    },
    [nodeGpuPoolRef, nodeLookupRef]
  );

  const resolveTargetFromInstanceId = useCallback(
    (instanceId: number | undefined): InteractionTarget | null => {
      if (typeof instanceId !== "number") return null;
      return createTargetForSlot(instanceId);
    },
    [createTargetForSlot]
  );

  const resolveTargetForEvent = useCallback(
    (event: NodeInteractionEvent) => {
      const directTarget = resolveTargetFromInstanceId(event.instanceId);
      if (directTarget) return directTarget;

      const typedEvent = asPointerEvent(event);
      if (!typedEvent) return null;
      return activePointerTargetsRef.current.get(typedEvent.pointerId) ?? null;
    },
    [resolveTargetFromInstanceId]
  );

  const rememberTargetForEvent = useCallback(
    (event: NodeInteractionEvent) => {
      const target = resolveTargetForEvent(event);
      lastEventTargetRef.current = target;

      const typedEvent = asPointerEvent(event);
      if (typedEvent && target) {
        activePointerTargetsRef.current.set(typedEvent.pointerId, target);
      }

      return target;
    },
    [resolveTargetForEvent]
  );

  const interactionLifecycle = useInteractionLifecycle({
    lockReason: "entity-interaction:node-instanced",
    enabled: true,
    isCanvas: false,
  });

  const { bindWithArgs, createOnClickCallback } = usePointerAdapter({
    hitTestFn: () => lastEventTargetRef.current,
    isCanvas: false,
    fallbackTarget: null,
    enableHover: false,
    trackPointerMove: false,
    enableSelectOnPointerUp: false,
    enableLongPressContextMenu: undefined,
    enableRightClickContextMenu: true,
    dragPointerButtons: 1,
  });

  const boundHandlers = useMemo(
    () =>
      bindWithArgs() as Record<
        string,
        ((event: ThreeEvent<PointerEvent>) => void) | undefined
      >,
    [bindWithArgs]
  );

  const onClick = useMemo(
    () => createOnClickCallback(),
    [createOnClickCallback]
  );

  // Keep the target under the pointer fresh so click/drag resolve correctly.
  // Hover styling is owned by useNodeGpuPicking, not this handler.
  const onPointerMove = useCallback(
    (event: ThreeEvent<PointerEvent>) => {
      rememberTargetForEvent(event);
      boundHandlers.onPointerMove?.(event);
      event.stopPropagation();
    },
    [boundHandlers, rememberTargetForEvent]
  );

  const onPointerDown = useCallback(
    (event: ThreeEvent<PointerEvent>) => {
      rememberTargetForEvent(event);
      interactionLifecycle.onPointerDown(event);
      boundHandlers.onPointerDown?.(event);
    },
    [boundHandlers, interactionLifecycle, rememberTargetForEvent]
  );

  const onDragStart = useCallback(
    (event: ThreeEvent<PointerEvent>) => {
      rememberTargetForEvent(event);
      interactionLifecycle.onDragStart(event);
      boundHandlers.onDragStart?.(event);
    },
    [boundHandlers, interactionLifecycle, rememberTargetForEvent]
  );

  const onDrag = useCallback(
    (event: ThreeEvent<PointerEvent>) => {
      rememberTargetForEvent(event);
      boundHandlers.onDrag?.(event);
    },
    [boundHandlers, rememberTargetForEvent]
  );

  const forgetPointerTarget = useCallback((event: NodeInteractionEvent) => {
    const typedEvent = asPointerEvent(event);
    if (typedEvent) {
      activePointerTargetsRef.current.delete(typedEvent.pointerId);
    }
    lastEventTargetRef.current = null;
  }, []);

  const onPointerUp = useCallback(
    (event: ThreeEvent<PointerEvent>) => {
      rememberTargetForEvent(event);
      boundHandlers.onPointerUp?.(event);
      interactionLifecycle.onPointerUp(event);
      forgetPointerTarget(event);
    },
    [boundHandlers, forgetPointerTarget, interactionLifecycle, rememberTargetForEvent]
  );

  const onPointerCancel = useCallback(
    (event: ThreeEvent<PointerEvent>) => {
      rememberTargetForEvent(event);
      boundHandlers.onPointerCancel?.(event);
      interactionLifecycle.onPointerCancel(event);
      forgetPointerTarget(event);
    },
    [boundHandlers, forgetPointerTarget, interactionLifecycle, rememberTargetForEvent]
  );

  const onDragEnd = useCallback(
    (event: ThreeEvent<PointerEvent>) => {
      rememberTargetForEvent(event);
      boundHandlers.onDragEnd?.(event);
      interactionLifecycle.onDragEnd(event);
      forgetPointerTarget(event);
    },
    [boundHandlers, forgetPointerTarget, interactionLifecycle, rememberTargetForEvent]
  );

  const dispatch = useInteractionHubStore((state) => state.dispatch);
  const handleClick = useCallback(
    (event: NodeClickEvent) => {
      const target = rememberTargetForEvent(event);
      onClick(event);
      forgetPointerTarget(event);
      // A finger's double-tap on a node flies to it, as a double-click does (`touchDoubleTap.ts`).
      const { clientX, clientY } = event.nativeEvent;
      if (registerTap(clientX, clientY) && target?.type === "node" && typeof target.id === "string") {
        dispatch(event.nativeEvent, {
          type: "cameraFocus",
          mode: "manual",
          target: { type: "node", id: target.id },
        });
      }
    },
    [dispatch, forgetPointerTarget, onClick, rememberTargetForEvent]
  );

  return {
    handlers: {
      onPointerMove,
      onPointerDown,
      onPointerUp,
      onPointerCancel,
      onDragStart,
      onDrag,
      onDragEnd,
      onClick: handleClick,
    },
  };
};
