import { useCallback, useMemo, useRef, useEffect } from "react";

import { useInteractionPolicyStore } from "@/features/interaction/policy/interactionPolicyStore";
import { shouldLockCamera } from "@/features/interaction/policy/PolicyEngine";
import { useRadialMenuStore } from "@/features/interaction/state/radialMenuStore";
import { createCameraLockToken , subscribePointerLifecycle } from "@/features/interaction/utils";
import {
  getNativeEvent,
  type PointerInputEvent,
} from "@/features/interaction/utils";

interface InteractionLifecycleHandlers {
  onPointerDown: (event: PointerInputEvent) => void;
  onDragStart: (event: PointerInputEvent) => void;
  onPointerUp: (event: PointerInputEvent) => void;
  onPointerCancel: (event: PointerInputEvent) => void;
  onDragEnd: (event: PointerInputEvent) => void;
  releaseAll: () => void;
}

interface UseInteractionLifecycleOptions {
  lockReason: string;
  enabled?: boolean;
  isCanvas?: boolean;
}

const getPointerEvent = (event: PointerInputEvent): PointerEvent | null => {
  const nativeEvent = getNativeEvent(event);
  if (nativeEvent instanceof PointerEvent) {
    return nativeEvent;
  }
  return null;
};

const getPointerId = (event: PointerInputEvent): number | null => {
  const pointerEvent = getPointerEvent(event);
  if (pointerEvent && typeof pointerEvent.pointerId === "number") {
    return pointerEvent.pointerId;
  }
  return null;
};

const getPointerButton = (event: PointerInputEvent): number | null => {
  const pointerEvent = getPointerEvent(event);
  if (pointerEvent && pointerEvent.pointerType !== "mouse") {
    return null;
  }
  if (pointerEvent && typeof pointerEvent.button === "number") {
    return pointerEvent.button;
  }
  return null;
};

const getPointerType = (event: PointerInputEvent): string | null => {
  const pointerEvent = getPointerEvent(event);
  return pointerEvent?.pointerType ?? null;
};

export const useInteractionLifecycle = ({
  lockReason,
  enabled = true,
  isCanvas = false,
}: UseInteractionLifecycleOptions): InteractionLifecycleHandlers => {
  const lockToken = useMemo(() => createCameraLockToken(lockReason), [lockReason]);
  const activePointerIdsRef = useRef<Set<number>>(new Set());
  const unsubscribeRef = useRef<(() => void) | null>(null);
  const isMenuOpenRef = useRef(false);
  const policy = useInteractionPolicyStore((state) => state.policy);

  useEffect(() => {
    const syncMenuOpen = () => {
      const radialMenu = useRadialMenuStore.getState();
      isMenuOpenRef.current = radialMenu.isOpen;
    };
    syncMenuOpen();
    return useRadialMenuStore.subscribe(syncMenuOpen);
  }, []);

  const stopListening = useCallback(() => {
    if (!unsubscribeRef.current) return;
    unsubscribeRef.current();
    unsubscribeRef.current = null;
  }, []);

  const releaseAll = useCallback(() => {
    activePointerIdsRef.current.clear();
    lockToken.release();
    stopListening();
  }, [lockToken, stopListening]);

  const ensureListening = useCallback(() => {
    if (unsubscribeRef.current) return;
    unsubscribeRef.current = subscribePointerLifecycle((event) => {
      if (event.type === "pointerup" || event.type === "pointercancel") {
        const pointerId = event.event.pointerId;
        if (!activePointerIdsRef.current.has(pointerId)) return;
        activePointerIdsRef.current.delete(pointerId);
        if (activePointerIdsRef.current.size === 0) {
          releaseAll();
        }
        return;
      }
      releaseAll();
    });
  }, [releaseAll]);

  const shouldAcquireLock = useCallback(
    (event: PointerInputEvent, trigger: "pointerDown" | "dragStart") => {
      if (!enabled) return false;
      const pointerType = getPointerType(event);
      // A finger never takes the camera from a press: one finger orbits and two pinch
      // wherever they land, nodes included. With a node under most fingers in a dense
      // graph, a lock here left the phone unable to orbit or zoom. A node is the
      // finger's only after a long-press arms it (`beginNodePathGesture`).
      if (pointerType === "touch") return false;
      const effectiveTrigger =
        trigger === "pointerDown" &&
        pointerType &&
        pointerType !== "mouse" &&
        policy.lockCameraOn === "dragStart"
          ? "dragStart"
          : trigger;
      return shouldLockCamera(policy, {
        trigger: effectiveTrigger,
        button: getPointerButton(event),
        isCanvas,
        isMenuOpen: isMenuOpenRef.current,
      });
    },
    [enabled, isCanvas, policy]
  );

  const onPointerDown = useCallback(
    (event: PointerInputEvent) => {
      if (!shouldAcquireLock(event, "pointerDown")) return;
      const pointerId = getPointerId(event);
      if (pointerId != null) {
        activePointerIdsRef.current.add(pointerId);
        ensureListening();
      }
      lockToken.acquire();
    },
    [ensureListening, lockToken, shouldAcquireLock]
  );

  const onDragStart = useCallback(
    (event: PointerInputEvent) => {
      if (!shouldAcquireLock(event, "dragStart")) return;
      const pointerId = getPointerId(event);
      if (pointerId != null) {
        activePointerIdsRef.current.add(pointerId);
        ensureListening();
      }
      lockToken.acquire();
    },
    [ensureListening, lockToken, shouldAcquireLock]
  );

  const endPointer = useCallback(
    (event: PointerInputEvent) => {
      if (!enabled) return;
      const pointerId = getPointerId(event);
      if (pointerId == null) {
        releaseAll();
        return;
      }
      activePointerIdsRef.current.delete(pointerId);
      if (activePointerIdsRef.current.size === 0) {
        releaseAll();
      }
    },
    [enabled, releaseAll]
  );

  const onDragEnd = useCallback(
    (_event: PointerInputEvent) => {
      if (!enabled) return;
      releaseAll();
    },
    [enabled, releaseAll]
  );

  useEffect(() => {
    return () => {
      releaseAll();
    };
  }, [releaseAll]);

  return useMemo(
    () => ({
      onPointerDown,
      onDragStart,
      onPointerUp: endPointer,
      onPointerCancel: endPointer,
      onDragEnd,
      releaseAll,
    }),
    [onPointerDown, onDragStart, endPointer, onDragEnd, releaseAll]
  );
};
