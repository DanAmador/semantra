import {
  stopEventPropagation,
} from "@/features/interaction/adapters/pointerHandlerInternals";
import type { ClickCallbackDeps } from "@/features/interaction/adapters/pointerHandlerTypes";
import { pointerIdFromPointerEvent , resolveTargetFromArgs } from "@/features/interaction/utils";
import {
  asPointerEvent,
  type PointerArgs,
  type PointerInputEvent,
} from "@/features/interaction/utils";

export const createOnClickCallbackFactory =
  (deps: ClickCallbackDeps) => (...args: PointerArgs) =>
  (event: PointerInputEvent) => {
    const typedEvent = asPointerEvent(event);
    if (!typedEvent) {
      stopEventPropagation(event);
      return;
    }
    const pointerId = pointerIdFromPointerEvent(typedEvent);
    const summary = deps.pointerSummaryRef.current.get(pointerId.id);

    if (summary?.handledContextMenu || summary?.wasDrag) {
      deps.pointerSummaryRef.current.delete(pointerId.id);
      stopEventPropagation(event);
      return;
    }

    const target = resolveTargetFromArgs({
      typedEvent,
      args,
      getTargetFromArgs: deps.getTargetFromArgs,
      hitTestFn: deps.hitTestFn,
    });
    if (!target) {
      deps.pointerSummaryRef.current.delete(pointerId.id);
      return;
    }

    if (!deps.isCanvas) {
      deps.dispatch(typedEvent, {
        type: "selectEnd",
        target,
        wasDrag: false,
      });
    }

    deps.pointerSummaryRef.current.delete(pointerId.id);
    stopEventPropagation(event);
  };
