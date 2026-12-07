import type { ThreeEvent } from "@react-three/fiber";
import { useId, useMemo } from "react";

import { usePointerAdapter } from "@/features/interaction/adapters/usePointerAdapter";
import { useInteractionLifecycle } from "@/features/interaction/hooks/useInteractionLifecycle";
import type { InteractionTarget } from "@/features/interaction/intents";
import type { PointerArg, PointerArgs } from "@/features/interaction/utils";

interface InteractionBinderCapabilities {
  trackPointerMove?: boolean;
  enableHover?: boolean;
  selectOnPointerUp?: boolean;
  longPressContextMenu?: boolean;
  rightClickContextMenu?: boolean;
  dragPointerButtons?: number | number[];
  cameraLock?: boolean;
}

interface ResolvedInteractionBinderCapabilities {
  trackPointerMove: boolean;
  enableHover: boolean;
  selectOnPointerUp: boolean;
  longPressContextMenu?: boolean;
  rightClickContextMenu?: boolean;
  dragPointerButtons: number | number[];
  cameraLock: boolean;
}

interface UseInteractionBinderFactoryOptions {
  target: InteractionTarget;
  bindArg?: PointerArg;
  getTargetFromArgs?: (args: PointerArgs) => InteractionTarget | null;
  capabilities?: InteractionBinderCapabilities;
  lockReasonPrefix?: string;
}

export const useInteractionBinderFactory = ({
  target,
  bindArg,
  getTargetFromArgs,
  capabilities,
  lockReasonPrefix = "target-interaction",
}: UseInteractionBinderFactoryOptions) => {
  const instanceId = useId();

  const resolvedCapabilities: ResolvedInteractionBinderCapabilities = {
    trackPointerMove: capabilities?.trackPointerMove ?? true,
    enableHover: capabilities?.enableHover ?? false,
    selectOnPointerUp: capabilities?.selectOnPointerUp ?? false,
    longPressContextMenu: capabilities?.longPressContextMenu,
    rightClickContextMenu: capabilities?.rightClickContextMenu,
    dragPointerButtons: capabilities?.dragPointerButtons ?? 1,
    cameraLock: capabilities?.cameraLock ?? true,
  };

  const orbitLockReason = useMemo(
    () => `${lockReasonPrefix}:${target.type}:${target.id ?? "unset"}:${instanceId}`,
    [instanceId, lockReasonPrefix, target.id, target.type]
  );

  const interactionLifecycle = useInteractionLifecycle({
    lockReason: orbitLockReason,
    enabled: resolvedCapabilities.cameraLock,
    isCanvas: target.type === "canvas",
  });

  const { bindWithArgs, createOnClickCallback } = usePointerAdapter({
    hitTestFn: () => null,
    getTargetFromArgs,
    isCanvas: false,
    fallbackTarget: target,
    enableHover: resolvedCapabilities.enableHover,
    trackPointerMove: resolvedCapabilities.trackPointerMove,
    enableSelectOnPointerUp: resolvedCapabilities.selectOnPointerUp,
    enableLongPressContextMenu: resolvedCapabilities.longPressContextMenu,
    enableRightClickContextMenu: resolvedCapabilities.rightClickContextMenu,
    dragPointerButtons: resolvedCapabilities.dragPointerButtons,
  });

  return useMemo(() => {
    const bound = bindWithArgs(bindArg ?? target) as Record<
      string,
      (event: ThreeEvent<PointerEvent>) => void
    >;

    const boundTarget = bindArg ?? target;
    const onClick = createOnClickCallback(boundTarget);

    return {
      ...bound,
      onPointerDown: (event: ThreeEvent<PointerEvent>) => {
        interactionLifecycle.onPointerDown(event);
        bound.onPointerDown?.(event);
      },
      onDragStart: (event: ThreeEvent<PointerEvent>) => {
        interactionLifecycle.onDragStart(event);
        bound.onDragStart?.(event);
      },
      onPointerUp: (event: ThreeEvent<PointerEvent>) => {
        bound.onPointerUp?.(event);
        interactionLifecycle.onPointerUp(event);
      },
      onPointerCancel: (event: ThreeEvent<PointerEvent>) => {
        bound.onPointerCancel?.(event);
        interactionLifecycle.onPointerCancel(event);
      },
      onDragEnd: (event: ThreeEvent<PointerEvent>) => {
        bound.onDragEnd?.(event);
        interactionLifecycle.onDragEnd(event);
      },
      onClick,
    };
  }, [
    bindArg,
    bindWithArgs,
    createOnClickCallback,
    interactionLifecycle,
    target,
  ]);
};
