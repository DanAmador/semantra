/**
 * How many frames have re-applied the camera's zoom-out limit (`useCameraConstraints`, which runs
 * on every rendered frame and sizes the limit from the graph's live radius).
 *
 * An arrival in an empty Scene holds its first frame while the limit is still the empty Scene's
 * (`arrivalFraming.ts`, `keepGraphInView`'s `waitForLimit`). Only a rendered frame can grow the
 * limit, so the wait is counted in these frames, not in polls: a big import holds the main thread
 * in long stretches, its polls keep firing between them with no frame rendered, and a wait
 * counted in polls ran out with the limit still 400.
 */
let framesApplied = 0;

/** Rendered frames, from the first look the limit holds back, before a frame it caps is taken anyway. */
export const LIMIT_WAIT_FRAMES = 30;

/** `useCameraConstraints`: one more frame has re-applied the limit. */
export const noteZoomLimitApplied = (): void => {
  framesApplied += 1;
};

export const zoomLimitFramesApplied = (): number => framesApplied;
