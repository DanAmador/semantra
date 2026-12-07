export type CameraLockTiming = "pointerDown" | "dragStart" | "never";

/**
 * Touch/pen long-press grammar: no longer opens the context menu on touch. `node`
 * release-in-place explores (or drag-off arms the path gizmo); `canvas` arms the
 * selection tool; `"off"` disables it. Right-click still opens the menu, unaffected.
 */
export interface LongPressPolicy {
  node: "explore-or-path" | "off";
  canvas: "arm-select" | "off";
}

export interface InteractionPolicy {
  lockCameraOn: CameraLockTiming;
  lockCameraForButtons: number[];
  allowCanvasDragPassThrough: boolean;
  blockPassThroughWhenMenuOpen: boolean;
  longPress: LongPressPolicy;
  longPressDurationMs: number;
}

export const defaultInteractionPolicy: InteractionPolicy = {
  lockCameraOn: "dragStart",
  lockCameraForButtons: [1],
  allowCanvasDragPassThrough: true,
  blockPassThroughWhenMenuOpen: true,
  longPress: { node: "explore-or-path", canvas: "arm-select" },
  longPressDurationMs: 500,
};

export const createInteractionPolicy = (
  overrides?: Partial<InteractionPolicy>
): InteractionPolicy => ({
  ...defaultInteractionPolicy,
  ...(overrides ?? {}),
});
