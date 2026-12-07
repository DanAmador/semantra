import { createOnClickCallbackFactory } from "@/features/interaction/adapters/pointerHandlers.click";
import {
  createOnPointerDownHandler,
} from "@/features/interaction/adapters/pointerHandlers.down";
import {
  createOnDragEndHandler,
  createOnDragHandler,
  createOnDragStartHandler,
} from "@/features/interaction/adapters/pointerHandlers.drag";
import { createOnPointerMoveHandler } from "@/features/interaction/adapters/pointerHandlers.move";
import {
  createOnPointerCancelHandler,
  createOnPointerUpHandler,
} from "@/features/interaction/adapters/pointerHandlers.upCancel";
import type { PointerHandlerDeps } from "@/features/interaction/adapters/pointerHandlerTypes";

export const createPointerHandlers = (deps: PointerHandlerDeps) => ({
  onPointerDown: createOnPointerDownHandler(deps),
  onDragStart: createOnDragStartHandler(deps),
  onDrag: createOnDragHandler(deps),
  onPointerUp: createOnPointerUpHandler(deps),
  onDragEnd: createOnDragEndHandler(deps),
  onPointerCancel: createOnPointerCancelHandler(deps),
  onPointerMove: createOnPointerMoveHandler(deps),
});

export { createOnClickCallbackFactory };
