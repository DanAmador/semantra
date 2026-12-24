import { useThree } from "@react-three/fiber";
import { useCallback, useEffect, useMemo, useRef, type MutableRefObject } from "react";
import type { Scene} from "three";
import { Matrix4, NearestFilter, UnsignedByteType, WebGLRenderTarget } from "three";

import { useInteractivePathStore } from "@/features/interaction/state/interactivePathStore";

// Shared GPU-hover-picking scaffolding for the node and edge pickers: both render pickable objects into an off-screen id buffer and read the cursor pixel. This module owns the render-to-FBO mechanic and pointer plumbing; each caller keeps its own gating, mesh sync, decode, and dispatch.

/** The canvas's top-left corner, in client pixels. */
export interface CanvasOrigin {
  left: number;
  top: number;
}

export interface GpuPixelReader {
  /** Renders the picking scene and reads the pixel under `clientX/clientY`, for a canvas whose corner is at `origin`; null when out of canvas bounds (distinct from a decoded "no hit"). Reused buffer, decode before the next call. */
  readAt: (clientX: number, clientY: number, origin: CanvasOrigin) => Uint8Array | null;
  /**
   * Renders the picking scene once and reads the square `reach` pixels around the point: the pixel
   * `dx, dy` from it (down and right), null off the canvas. Null when the point itself is off it.
   */
  readAround: (
    clientX: number,
    clientY: number,
    origin: CanvasOrigin,
    reach: number,
  ) => ((dx: number, dy: number) => Uint8Array | null) | null;
}

// Owns the id-FBO and render -> convert -> read mechanic node/edge picking share byte-for-byte; caller passes a picking Scene (mesh built/synced each frame) and reads a pixel on demand.
export const useGpuPixelReader = (pickingScene: Scene): GpuPixelReader => {
  const gl = useThree((state) => state.gl);
  const camera = useThree((state) => state.camera);
  const size = useThree((state) => state.size);

  const pickingFBO = useMemo(
    () =>
      new WebGLRenderTarget(size.width, size.height, {
        minFilter: NearestFilter,
        magFilter: NearestFilter,
        type: UnsignedByteType,
      }),
    // Sized imperatively below; only allocate once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  useEffect(() => {
    pickingFBO.setSize(size.width, size.height);
  }, [size, pickingFBO]);

  const pixelBuffer = useRef(new Uint8Array(4));

  // Render the id pass into the FBO; returns the buffer pixel of a client point, null off canvas.
  const renderIds = useCallback(
    (clientX: number, clientY: number, origin: CanvasOrigin): { px: number; py: number } | null => {
      const prevTarget = gl.getRenderTarget();
      const prevAutoClear = gl.autoClear;
      gl.autoClear = true;
      gl.setRenderTarget(pickingFBO);
      gl.render(pickingScene, camera);
      gl.setRenderTarget(prevTarget);
      gl.autoClear = prevAutoClear;

      // Client → canvas pixel (bottom-origin) coords. The id buffer is the canvas's CSS size, so
      // one CSS pixel is one buffer pixel: CSS row `y` from the top is buffer row `height - 1 - y`.
      const px = Math.floor(clientX - origin.left);
      const py = size.height - 1 - Math.floor(clientY - origin.top);
      return px < 0 || px >= size.width || py < 0 || py >= size.height ? null : { px, py };
    },
    [gl, camera, size, pickingFBO, pickingScene],
  );

  const readAt = useCallback(
    (clientX: number, clientY: number, origin: CanvasOrigin): Uint8Array | null => {
      const at = renderIds(clientX, clientY, origin);
      if (!at) return null;
      const pixel = pixelBuffer.current;
      gl.readRenderTargetPixels(pickingFBO, at.px, at.py, 1, 1, pixel);
      return pixel;
    },
    [gl, pickingFBO, renderIds],
  );

  const readAround = useCallback(
    (clientX: number, clientY: number, origin: CanvasOrigin, reach: number) => {
      const at = renderIds(clientX, clientY, origin);
      if (!at) return null;
      const left = Math.max(0, at.px - reach);
      const bottom = Math.max(0, at.py - reach);
      const width = Math.min(size.width, at.px + reach + 1) - left;
      const height = Math.min(size.height, at.py + reach + 1) - bottom;
      const pixels = new Uint8Array(width * height * 4);
      gl.readRenderTargetPixels(pickingFBO, left, bottom, width, height, pixels);
      return (dx: number, dy: number): Uint8Array | null => {
        const x = at.px + dx - left;
        // Buffer rows run from the bottom up.
        const y = at.py - dy - bottom;
        if (x < 0 || x >= width || y < 0 || y >= height) return null;
        return pixels.subarray((y * width + x) * 4, (y * width + x) * 4 + 4);
      };
    },
    [gl, size, pickingFBO, renderIds],
  );

  useEffect(
    () => () => {
      pickingFBO.dispose();
    },
    [pickingFBO],
  );

  return { readAt, readAround };
};

export interface CanvasPointerTracker {
  /** True while a mouse pointer is over the canvas (touch/pen never hover). */
  isOverRef: MutableRefObject<boolean>;
  /** Latest client-space cursor position. */
  mousePosRef: MutableRefObject<{ x: number; y: number }>;
  /**
   * The canvas's corner in client pixels, kept current without measuring: every pointer event on
   * the canvas gives it (`clientX - offsetX`, the offset R3F's own raycast reads), and R3F's measure
   * (resize, scroll) gives it while the pointer rests. The dock moves the canvas with no window
   * resize (its host is adopted, never remounted), and a host page puts it anywhere.
   */
  originRef: MutableRefObject<CanvasOrigin>;
}

// Raw DOM pointer wiring both pickers need, independent of R3F's raycast dispatch: touch/pen are ignored, window blur ends hover, and a pointer already over the canvas at mount still activates. `onOverChange` fires on enter/leave/blur (not unmount); `onMove` fires after `mousePosRef` updates.
export const useCanvasPointerTracker = (handlers?: {
  onOverChange?: (over: boolean) => void;
  onMove?: () => void;
}): CanvasPointerTracker => {
  const gl = useThree((state) => state.gl);
  const size = useThree((state) => state.size);

  const isOverRef = useRef(false);
  const mousePosRef = useRef({ x: 0, y: 0 });
  const originRef = useRef<CanvasOrigin>({ left: size.left, top: size.top });

  // R3F re-measures the canvas on a resize and on a scroll (and hands a new `size` each time): take
  // its corner, so a pick while the pointer rests is right too.
  useEffect(() => {
    originRef.current.left = size.left;
    originRef.current.top = size.top;
  }, [size]);

  // Keep latest handlers reachable without re-subscribing listeners each render.
  const handlersRef = useRef(handlers);
  handlersRef.current = handlers;

  useEffect(() => {
    const canvas = gl.domElement;
    // Where the canvas is, from the event itself: no layout read beyond the one R3F's raycast makes.
    const followCanvas = (event: PointerEvent) => {
      if (event.target !== canvas) return;
      originRef.current.left = event.clientX - event.offsetX;
      originRef.current.top = event.clientY - event.offsetY;
    };

    const setOver = (over: boolean) => {
      if (isOverRef.current === over) return;
      isOverRef.current = over;
      handlersRef.current?.onOverChange?.(over);
    };

    const onPointerEnter = (event: PointerEvent) => {
      followCanvas(event);
      setOver(true);
    };
    // A press asks for picks of its own (the relation menu's edge pick): it must land where it is.
    const onPointerDown = followCanvas;
    const onPointerLeave = () => setOver(false);
    const onWindowBlur = () => setOver(false);
    const onPointerMove = (event: PointerEvent) => {
      followCanvas(event);
      // Touch/pen never hover; don't spend a pick on them. The one exception is a finger
      // drawing a path from a long-pressed node: the node under it is where the path ends.
      if (
        (event.pointerType === "touch" || event.pointerType === "pen") &&
        !useInteractivePathStore.getState().isActive
      ) {
        return;
      }
      // Covers the pointer already over the canvas at mount (no pointerenter fires).
      if (!isOverRef.current) setOver(true);
      mousePosRef.current = { x: event.clientX, y: event.clientY };
      handlersRef.current?.onMove?.();
    };

    canvas.addEventListener("pointerenter", onPointerEnter);
    canvas.addEventListener("pointerdown", onPointerDown);
    canvas.addEventListener("pointerleave", onPointerLeave);
    canvas.addEventListener("pointermove", onPointerMove);
    window.addEventListener("blur", onWindowBlur);

    return () => {
      canvas.removeEventListener("pointerenter", onPointerEnter);
      canvas.removeEventListener("pointerdown", onPointerDown);
      canvas.removeEventListener("pointerleave", onPointerLeave);
      canvas.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("blur", onWindowBlur);
    };
  }, [gl]);

  return { isOverRef, mousePosRef, originRef };
};

// Per-frame camera-movement detector shared by both hover pickers: compares the camera's world matrix against the last-seen snapshot, so simulation-only node jitter never flips hover on/off. Each caller holds its own snapshot.
export const useCameraMoved = (): (() => boolean) => {
  const camera = useThree((state) => state.camera);
  const lastMatrixRef = useRef(new Matrix4());

  return useCallback(() => {
    const moved = !camera.matrixWorld.equals(lastMatrixRef.current);
    if (moved) lastMatrixRef.current.copy(camera.matrixWorld);
    return moved;
  }, [camera]);
};
