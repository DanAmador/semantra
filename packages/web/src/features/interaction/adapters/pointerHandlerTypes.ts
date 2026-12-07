import type { MutableRefObject } from "react";

import type { InteractionTarget } from "@/features/interaction/intents";
import type { PartialIntent } from "@/features/interaction/state/interactionHubStore";
import type { PointerMemo ,
  PointerArgs,
  PointerInputEvent,
} from "@/features/interaction/utils";

export interface PointerSummary {
  handledContextMenu: boolean;
  wasDrag: boolean;
}

export type PointerMemoLookup = (typedEvent: PointerEvent) => {
  pointerMemo: PointerMemo;
  pointerId: { id: number };
};

export type ResolveTargetFn = (
  typedEvent: PointerEvent,
  args: PointerArgs | undefined,
  rawEvent: PointerInputEvent
) => InteractionTarget | null;

export type EnsureTargetFn = (
  target: InteractionTarget | null,
  rawEvent: PointerInputEvent
) => InteractionTarget;

export interface PointerHandlerDeps {
  dispatch: (
    event: PointerEvent | MouseEvent | KeyboardEvent,
    partialIntent: PartialIntent
  ) => void;
  hitTestFn: (event: PointerEvent) => InteractionTarget | null;
  getTargetFromArgs?: (args: PointerArgs) => InteractionTarget | null;
  onPointerMiss?: (event: PointerEvent) => void;
  isCanvas: boolean;
  enableHover: boolean;
  stopHoverPropagation: boolean;
  enableSelectOnPointerUp: boolean;
  enableLongPressContextMenu: boolean;
  enableRightClickContextMenu: boolean;
  resolvedLongPressDuration: number;
  dragPointerButtons?: number | number[];
  clickMoveThresholdPx: number;
  pointerSummaryRef: MutableRefObject<Map<number, PointerSummary>>;
  pointerMemoRef: MutableRefObject<Map<number, PointerMemo>>;
  getPointerMemoForEvent: PointerMemoLookup;
  resolveTarget: ResolveTargetFn;
  ensureTarget: EnsureTargetFn;
  trackTouchPointer?: (
    event: PointerEvent,
    action: "down" | "up" | "cancel"
  ) => void;
  shouldSuppressContextMenu?: (event: PointerEvent) => boolean;
}

export interface PointerEventHandlerArgs {
  event: PointerInputEvent;
  args?: PointerArgs;
  /** The gesture's pointer position when the pointer went down (use-gesture's `initial`). */
  initial?: readonly [number, number];
}

export interface PointerUpHandlerArgs {
  event: PointerInputEvent;
  args?: PointerArgs;
  buttons?: number;
}

export interface PointerMoveHandlerArgs {
  event: PointerInputEvent;
  args?: PointerArgs;
}

export type ClickCallbackDeps = Pick<
  PointerHandlerDeps,
  "dispatch" | "getTargetFromArgs" | "hitTestFn" | "isCanvas" | "pointerSummaryRef"
>;
