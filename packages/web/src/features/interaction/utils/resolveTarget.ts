import type { Vector3Like } from "three";

import type { InteractionTarget, InteractionTargetSummary } from "@/features/interaction/intents";
import type {
  PointerArgs,
  PointerInputEvent,
} from "@/features/interaction/utils/typedEvents";
import { isR3FPointerEvent } from "@/features/interaction/utils/typedEvents";
import { worldFromRay } from "@/shared/lib/coords";

interface ResolveTargetOptions {
  typedEvent: PointerEvent;
  args: PointerArgs | undefined;
  rawEvent: PointerInputEvent;
  getTargetFromArgs?: (args: PointerArgs) => InteractionTarget | null;
  hitTestFn: (event: PointerEvent) => InteractionTarget | null;
  isCanvas?: boolean;
  resolveCanvasTarget?: (
    event: PointerInputEvent,
    distance: number
  ) => InteractionTarget | null;
  canvasWorldDistance: number;
}

interface EnsureTargetOptions {
  target: InteractionTarget | null;
  rawEvent: PointerInputEvent;
  isCanvas?: boolean;
  resolveCanvasTarget?: (
    event: PointerInputEvent,
    distance: number
  ) => InteractionTarget | null;
  canvasWorldDistance: number;
}

interface ResolveTargetFromArgsOptions {
  typedEvent: PointerEvent;
  args: PointerArgs | undefined;
  getTargetFromArgs?: (args: PointerArgs) => InteractionTarget | null;
  hitTestFn: (event: PointerEvent) => InteractionTarget | null;
}

export const withTargetPayload = (
  target: InteractionTarget | null
): InteractionTarget | null => {
  if (!target) return null;
  const summary: InteractionTargetSummary = {
    type: target.type,
    id: target.id,
    worldPosition: target.worldPosition,
  };
  return {
    ...target,
    payload: {
      ...(target.payload ?? {}),
      target: summary,
    },
  };
};

export const resolveInteractionTarget = ({
  typedEvent,
  args,
  rawEvent,
  getTargetFromArgs,
  hitTestFn,
  isCanvas,
  resolveCanvasTarget,
  canvasWorldDistance,
}: ResolveTargetOptions): InteractionTarget | null => {
  let target: InteractionTarget | null = null;
  if (getTargetFromArgs && args && args.length > 0) {
    target = getTargetFromArgs(args);
  }
  if (!target) {
    target = hitTestFn(typedEvent);
  }
  if (!target && isCanvas && resolveCanvasTarget) {
    target = resolveCanvasTarget(rawEvent, canvasWorldDistance);
  }
  return withTargetPayload(target);
};

export const resolveTargetFromArgs = ({
  typedEvent,
  args,
  getTargetFromArgs,
  hitTestFn,
}: ResolveTargetFromArgsOptions): InteractionTarget | null => {
  let target: InteractionTarget | null = null;
  if (getTargetFromArgs && args && args.length > 0) {
    target = getTargetFromArgs(args);
  }
  if (!target) {
    target = hitTestFn(typedEvent);
  }
  return withTargetPayload(target);
};

export const ensureIntentTarget = ({
  target,
  rawEvent,
  isCanvas,
  resolveCanvasTarget,
  canvasWorldDistance,
}: EnsureTargetOptions): InteractionTarget => {
  if (target) {
    return withTargetPayload(target)!;
  }
  if (isCanvas) {
    return withTargetPayload(
      resolveCanvasTarget?.(rawEvent, canvasWorldDistance) ?? {
        type: "canvas",
        id: null,
      }
    )!;
  }
  return withTargetPayload({ type: "ui", id: null })!;
};

export const getWorldPositionFromEventRay = (
  event: PointerInputEvent,
  distance: number
): Vector3Like | null => {
  if (!isR3FPointerEvent(event)) {
    return null;
  }
  const origin = event.ray.origin;
  const direction = event.ray.direction;
  if (origin && direction) {
    return worldFromRay({ origin, direction }, distance);
  }
  return null;
};
