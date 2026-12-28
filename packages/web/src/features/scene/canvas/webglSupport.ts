import { newElement } from "@/shared/lib/dom";

/**
 * WebGL2 capability detection for the R3F canvas, so callers can swap in a guidance card
 * instead of letting the canvas crash or render black. Memoized: support can't change mid-session.
 */

let cachedResult: boolean | undefined;

const probeWebGL2 = (): boolean => {
  try {
    const canvas = newElement("canvas");
    const gl = canvas.getContext("webgl2");
    return gl != null;
  } catch {
    return false;
  }
};

export const detectWebGL2 = (): boolean => {
  if (cachedResult === undefined) {
    cachedResult = probeWebGL2();
  }
  return cachedResult;
};

/** Test-only: clears the memoized result so detection re-runs. */
export const __resetWebGL2DetectionCache = (): void => {
  cachedResult = undefined;
};
