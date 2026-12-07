import { useGesture } from "@use-gesture/react";
import { useRef, useCallback, useMemo, useEffect } from "react";

import {
  createOnClickCallbackFactory,
  createPointerHandlers,
} from "@/features/interaction/adapters/pointerHandlers";
import type {
  PointerSummary,
} from "@/features/interaction/adapters/pointerHandlerTypes";
import { resolveShouldSuppressContextMenu } from "@/features/interaction/adapters/resolveShouldSuppressContextMenu";
import { useGestureStore } from "@/features/interaction/gesture/gestureStore";
import type { InteractionTarget } from "@/features/interaction/intents";
import { useInteractionPolicyStore } from "@/features/interaction/policy/interactionPolicyStore";
import { useInteractionHubStore } from "@/features/interaction/state/interactionHubStore";
import { pointerIdFromPointerEvent , clearLongPress, createPointerMemo ,
  ensureIntentTarget,
  resolveInteractionTarget,
  withTargetPayload,
} from "@/features/interaction/utils";
import type {
  PointerArgs,
  PointerInputEvent,
} from "@/features/interaction/utils";

interface UsePointerAdapterOptions {
  /** Function to determine interaction target from pointer event */
  hitTestFn: (event: PointerEvent) => InteractionTarget | null;
  /** Optional: provide node/entity data for args-based binding */
  getTargetFromArgs?: (args: PointerArgs) => InteractionTarget | null;
  /** Whether this adapter handles canvas-level gestures */
  isCanvas?: boolean;
  /** Callback fired when hitTest resolves to null (useful for canvas background logic) */
  onPointerMiss?: (event: PointerEvent) => void;
  /** Whether to emit hover/hoverEnd intents (requires hitTestFn) */
  enableHover?: boolean;
  /** Whether to bind pointer-move handling for this adapter */
  trackPointerMove?: boolean;
  /** Whether to stop propagation during hover move handling (non-canvas only) */
  stopHoverPropagation?: boolean;
  /** Whether to emit selectEnd from `onPointerUp` (for R3F you may prefer `onClick`) */
  enableSelectOnPointerUp?: boolean;
  /** Whether to emit a context menu intent on touch/pen long-press */
  enableLongPressContextMenu?: boolean;
  /** Whether to emit a context menu intent on mouse right-click pointer-up (more reliable for instanced R3F objects) */
  enableRightClickContextMenu?: boolean;
  /** Duration in ms to trigger long-press context menu */
  longPressDuration?: number;
  /**
   * Configure which mouse button(s) can start a drag gesture.
   * Uses MouseEvent.buttons bitmask semantics (1=left, 2=right, 4=middle).
   * Defaults to 1 (left) which is appropriate for entity dragging.
   */
  dragPointerButtons?: number | number[];
  /**
   * For canvas context menus, derive a world position from R3F ray info when available.
   * This distance is along the ray direction from the ray origin.
   */
  canvasWorldPositionDistance?: number;
  /**
   * Optional resolver that can derive a canvas interaction target (including world coords)
   * from the gesture event when hit testing returns null.
   */
  resolveCanvasTarget?: (
    event: PointerInputEvent,
    distance: number
  ) => InteractionTarget | null;
  /** Fallback target for non-canvas bindings when args/hit-test fail */
  fallbackTarget?: InteractionTarget | null;
}

export const usePointerAdapter = (
  options: UsePointerAdapterOptions,
  gestureConfig?: Parameters<typeof useGesture>[1]
) => {
  const {
    hitTestFn,
    getTargetFromArgs,
    isCanvas = false,
    onPointerMiss,
    enableHover = true,
    trackPointerMove = true,
    enableSelectOnPointerUp = true,
    enableLongPressContextMenu,
    enableRightClickContextMenu = true,
    longPressDuration,
    dragPointerButtons,
    canvasWorldPositionDistance,
    resolveCanvasTarget,
    fallbackTarget,
  } = options;
  const dispatch = useInteractionHubStore((state) => state.dispatch);
  const policy = useInteractionPolicyStore((state) => state.policy);
  const resolvedLongPressDuration =
    longPressDuration ?? policy.longPressDurationMs;
  // Long-press is enabled per surface; explicit per-adapter override wins,
  // otherwise falls back to the surface's policy mode (canvas vs node).
  const resolvedEnableLongPressContextMenu =
    enableLongPressContextMenu ??
    (isCanvas
      ? policy.longPress.canvas !== "off"
      : policy.longPress.node !== "off");
  const clickMoveThresholdPx = 6;
  const resolvedDragPointerButtons = dragPointerButtons;
  const resolvedCanvasWorldDistance = canvasWorldPositionDistance ?? 200;
  const stopHoverPropagation = options.stopHoverPropagation ?? true;

  const pointerSummaryRef = useRef<Map<number, PointerSummary>>(new Map());
  const pointerMemoRef = useRef<Map<number, ReturnType<typeof createPointerMemo>>>(new Map());
  const activeTouchPointerIdsRef = useRef<Set<number>>(new Set());
  const isContextMenuSuppressedRef = useRef<() => boolean>(() => false);
  const isCameraDragSuppressingContextMenuRef = useRef<() => boolean>(() => false);

  useEffect(() => {
    const pointerSummary = pointerSummaryRef.current;
    const pointerMemos = pointerMemoRef.current;
    const activeTouchPointerIds = activeTouchPointerIdsRef.current;
    const syncInteractionHubActions = () => {
      const interactionHub = useInteractionHubStore.getState();
      isContextMenuSuppressedRef.current =
        interactionHub.isContextMenuSuppressed;
      isCameraDragSuppressingContextMenuRef.current =
        interactionHub.isCameraDragSuppressingContextMenu;
    };
    syncInteractionHubActions();
    const unsubscribeInteractionHub = useInteractionHubStore.subscribe(
      syncInteractionHubActions
    );
    return () => {
      unsubscribeInteractionHub();
      pointerSummary.clear();
      pointerMemos.forEach((memo, pointerId) => {
        clearLongPress(memo);
        useGestureStore.getState().clearLongPressIndicator(pointerId);
        if (memo.longPressRafId != null) {
          window.cancelAnimationFrame(memo.longPressRafId);
          memo.longPressRafId = undefined;
        }
      });
      pointerMemos.clear();
      activeTouchPointerIds.clear();
    };
  }, []);

  const trackTouchPointer = useCallback(
    (event: PointerEvent, action: "down" | "up" | "cancel") => {
      if (event.pointerType !== "touch") {
        return;
      }
      if (action === "down") {
        activeTouchPointerIdsRef.current.add(event.pointerId);
      } else {
        activeTouchPointerIdsRef.current.delete(event.pointerId);
      }
    },
    []
  );

  const isMultiTouchActive = useCallback(
    () => activeTouchPointerIdsRef.current.size > 1,
    []
  );

  const getPointerMemoForEvent = useCallback(
    (typedEvent: PointerEvent) => {
      const pointerId = pointerIdFromPointerEvent(typedEvent);
      let pointerMemo = pointerMemoRef.current.get(pointerId.id);
      if (!pointerMemo) {
        pointerMemo = createPointerMemo(null, typedEvent);
        pointerMemoRef.current.set(pointerId.id, pointerMemo);
      }
      return { pointerMemo, pointerId };
    },
    []
  );

  const resolveTarget = useCallback(
    (
      typedEvent: PointerEvent,
      args: PointerArgs | undefined,
      rawEvent: PointerInputEvent
    ) => {
      const resolved = resolveInteractionTarget({
        typedEvent,
        args,
        rawEvent,
        getTargetFromArgs,
        hitTestFn,
        isCanvas,
        resolveCanvasTarget,
        canvasWorldDistance: resolvedCanvasWorldDistance,
      });
      if (resolved) {
        return resolved;
      }
      if (fallbackTarget) {
        return withTargetPayload(fallbackTarget);
      }
      return null;
    },
    [
      getTargetFromArgs,
      hitTestFn,
      isCanvas,
      resolveCanvasTarget,
      resolvedCanvasWorldDistance,
      fallbackTarget,
    ]
  );

  const ensureTarget = useCallback(
    (
      target: InteractionTarget | null,
      rawEvent: PointerInputEvent
    ): InteractionTarget =>
      ensureIntentTarget({
        target,
        rawEvent,
        isCanvas,
        resolveCanvasTarget,
        canvasWorldDistance: resolvedCanvasWorldDistance,
      }),
    [isCanvas, resolveCanvasTarget, resolvedCanvasWorldDistance]
  );

  // The decision itself lives in `resolveShouldSuppressContextMenu` (a pure,
  // exported function) rather than inline here, so a test can exercise the
  // exact same order this hook runs instead of a hand-kept copy of it — a
  // reorder regression here (the C1 bug: camera-verdict.md) fails the shared
  // test immediately instead of only failing a mirror that drifted with it.
  const shouldSuppressContextMenu = useCallback(
    (event: PointerEvent) =>
      resolveShouldSuppressContextMenu({
        isCanvas,
        cameraDragSuppressing: isCameraDragSuppressingContextMenuRef.current(),
        contextMenuSuppressed: isContextMenuSuppressedRef.current(),
        pointerType: event.pointerType,
        multiTouchActive: isMultiTouchActive(),
      }),
    [isCanvas, isMultiTouchActive]
  );

  const defaultGestureConfig = useMemo(
    () => ({
      drag: {
        filterTaps: true,
        tapsThreshold: 6,
        pointer: {
          touch: true,
        },
      },
    }),
    []
  );

  const combinedGestureConfig = useMemo(() => {
    if (!gestureConfig) {
      return defaultGestureConfig;
    }
    const mergedDrag = {
      ...(defaultGestureConfig.drag ?? {}),
      ...(gestureConfig.drag ?? {}),
    };
    return {
      ...defaultGestureConfig,
      ...gestureConfig,
      drag: mergedDrag,
    };
  }, [defaultGestureConfig, gestureConfig]);

  const handlers = useMemo(() => {
    const allHandlers = createPointerHandlers({
      dispatch,
      hitTestFn,
      getTargetFromArgs,
      onPointerMiss,
      isCanvas,
      enableHover,
      stopHoverPropagation,
      enableSelectOnPointerUp,
      enableLongPressContextMenu: resolvedEnableLongPressContextMenu,
      enableRightClickContextMenu,
      resolvedLongPressDuration,
      dragPointerButtons: resolvedDragPointerButtons,
      clickMoveThresholdPx,
      pointerSummaryRef,
      pointerMemoRef,
      getPointerMemoForEvent,
      resolveTarget,
      ensureTarget,
      trackTouchPointer,
      shouldSuppressContextMenu,
    });

    if (trackPointerMove) {
      return allHandlers;
    }

    const {
      onPointerMove: _ignoredPointerMove,
      ...handlersWithoutPointerMove
    } = allHandlers;
    return handlersWithoutPointerMove;
  }, [
    dispatch,
    hitTestFn,
    getTargetFromArgs,
    onPointerMiss,
    isCanvas,
    enableHover,
    stopHoverPropagation,
    enableSelectOnPointerUp,
    resolvedEnableLongPressContextMenu,
    enableRightClickContextMenu,
    resolvedLongPressDuration,
    resolvedDragPointerButtons,
    clickMoveThresholdPx,
    pointerSummaryRef,
    pointerMemoRef,
    getPointerMemoForEvent,
    resolveTarget,
    ensureTarget,
    trackTouchPointer,
    shouldSuppressContextMenu,
    trackPointerMove,
  ]);

  const bind = useGesture(handlers, combinedGestureConfig);

  // Accepts args for instance-based (R3F) components, passed through to bind.
  const bindWithArgs = useCallback(
    (...args: PointerArgs) => {
      return bind(...args);
    },
    [bind]
  );

  // R3F entities often handle selection more reliably via onClick than onPointerUp;
  // this click handler reuses adapter state (wasDrag/contextMenu) when available.
  const createOnClickCallback = useMemo(
    () =>
      createOnClickCallbackFactory({
        dispatch,
        getTargetFromArgs,
        hitTestFn,
        isCanvas,
        pointerSummaryRef,
      }),
    [dispatch, getTargetFromArgs, hitTestFn, isCanvas, pointerSummaryRef]
  );

  return useMemo(
    () => ({ bind, bindWithArgs, createOnClickCallback }),
    [bind, bindWithArgs, createOnClickCallback]
  );
};
