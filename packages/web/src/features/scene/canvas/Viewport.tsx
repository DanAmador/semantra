import { Canvas } from "@react-three/fiber";
import { type ComponentProps, ReactNode, useCallback, useEffect, useRef } from "react";

import { useHoverStore } from "@/entities/brain/store";
import { useInteractionHubStore } from "@/features/interaction/state/interactionHubStore";
import { useRadialMenuStore } from "@/features/interaction/state/radialMenuStore";
import { CanvasContextMenu } from "@/features/interaction/ui/CanvasContextMenu/CanvasContextMenu";
import { isDoubleTapEcho, notePointerDown, registerTap } from "@/features/interaction/utils/touchDoubleTap";
import { PlayingStepName } from "@/features/scene/canvas/PlayingStepName";
import { detectWebGL2 } from "@/features/scene/canvas/webglSupport";
import { noteSceneMount, watchSceneGl } from "@/features/scene/dock/sceneProbe";
import { useSceneSessionStore } from "@/features/scene/state/sceneSessionStore";
import { usePreventPageZoom } from "@/shared/hooks/usePreventPageZoom";
import { cn } from "@/shared/lib/utils";

const DEFAULT_CAMERA_DISTANCE = 1000 as const;

const REPO_URL = "https://github.com/DanAmador/semantic-graph";

const GithubMark = ({ className }: { className?: string }) => (
  <svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true" className={className}>
    <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27s1.36.09 2 .27c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8" />
  </svg>
);

const WebGL2UnsupportedCard = ({ className }: { className?: string }) => (
  <div className={cn("relative flex h-full w-full items-center justify-center bg-slate-950 px-6", className)}>
    <div className="w-full max-w-md rounded-2xl border border-violet-500/30 bg-slate-900/95 px-6 py-5 text-center shadow-lg backdrop-blur-sm">
      <h2 className="text-sm font-semibold text-violet-200">
        WebGL2 required
      </h2>
      <p className="mt-2 text-sm text-slate-300">
        This demo needs WebGL2 for the 3D graph. Try Chrome, Edge, or Firefox
        on a device with graphics acceleration enabled.
      </p>
      <a
        href={REPO_URL}
        target="_blank"
        rel="noreferrer"
        className="mt-4 inline-flex items-center gap-1.5 text-xs text-violet-300 underline-offset-4 hover:text-violet-200 hover:underline"
      >
        <GithubMark className="h-3.5 w-3.5" />
        {REPO_URL}
      </a>
    </div>
  </div>
);

interface ViewportProps {
  children?: ReactNode;
  className?: string;
}

export const Viewport = ({ children, className }: ViewportProps) => {
  const sceneVisible = useSceneSessionStore((state) => state.sceneVisible);
  const dispatch = useInteractionHubStore((state) => state.dispatch);
  const { closeMenu } = useRadialMenuStore();
  const pointerDownPosRef = useRef<{ x: number; y: number } | null>(null);
  // Pinches belong to the camera, never to the page around it.
  usePreventPageZoom();

  const handlePointerDown = useCallback(
    (event: Parameters<NonNullable<ComponentProps<typeof Canvas>["onPointerDown"]>>[0]) => {
      pointerDownPosRef.current = { x: event.clientX, y: event.clientY };
      notePointerDown(event.pointerType);
    },
    [],
  );

  const handlePointerMissed = useCallback(
    (_event: MouseEvent) => {
      // Right-button misses must not close the menu.
      if (_event.button === 2) return;

      const start = pointerDownPosRef.current;
      pointerDownPosRef.current = null;
      if (start) {
        const dx = _event.clientX - start.x;
        const dy = _event.clientY - start.y;
        const dist = Math.sqrt(dx * dx + dy * dy);
        if (dist > 5) return; // panned/dragged
      }

      // Route background clicks through the interaction engine so normal selection
      // clearing and path-gesture interception share the same clear intent.
      dispatch(_event, {
        type: "clear",
        target: { type: "canvas", id: null },
        source: "pointer",
      });

      closeMenu();

      // A finger's double-tap on empty canvas fits the graph, as a double-click does.
      if (registerTap(_event.clientX, _event.clientY)) {
        dispatch(_event, {
          type: "cameraFocus",
          mode: "manual",
          target: { type: "centroid" },
        });
      }
    },
    [dispatch, closeMenu],
  );

  const handleDoubleClick = useCallback(
    (event: React.MouseEvent) => {
      const nativeEvent = event.nativeEvent;
      // A finger's double-tap is counted by the taps themselves (`touchDoubleTap.ts`).
      if (isDoubleTapEcho()) return;

      // The wrapping <Canvas onDoubleClick> is a plain DOM listener (Canvas forwards
      // unrecognized props to the div wrapping the real <canvas>), not an R3F raycast
      // event, so it can't tell us which node (if any) was under the cursor. The GPU
      // hover-pick (useNodeGpuPicking) already resolves that every frame the pointer is
      // over the canvas, so it doubles as our hit test here: whatever it currently holds
      // is what the pointer was sitting on when this double-click fired.
      const hoveredNodeId =
        useHoverStore.getState().hoveredNodeIds.values().next().value ?? null;

      // Fly-to focus (F12/[1]): bring the double-clicked node close to the centre, or fit
      // the whole scene on an empty-canvas double-click. Never clears the selection
      // the preceding clicks just made.
      dispatch(nativeEvent, {
        type: "cameraFocus",
        mode: "manual",
        target: hoveredNodeId
          ? { type: "node", id: hoveredNodeId }
          : { type: "centroid" },
      });
    },
    [dispatch],
  );

  // The docked layout's gate counts these (spec §3): the Scene must mount once and keep its context.
  // Both survive StrictMode's simulated remount: the mount is counted by this instance's identity,
  // and the context watcher is re-attached by the effect, since R3F calls `onCreated` only once.
  const sceneIdentity = useRef({});
  useEffect(() => noteSceneMount(sceneIdentity.current), []);
  const sceneGlElement = useRef<HTMLCanvasElement | null>(null);
  const stopWatchingSceneGl = useRef<(() => void) | null>(null);
  const watchCurrentSceneGl = useCallback(() => {
    stopWatchingSceneGl.current?.();
    stopWatchingSceneGl.current = sceneGlElement.current ? watchSceneGl(sceneGlElement.current) : null;
  }, []);
  useEffect(() => {
    watchCurrentSceneGl();
    return () => {
      stopWatchingSceneGl.current?.();
      stopWatchingSceneGl.current = null;
    };
  }, [watchCurrentSceneGl]);

  if (!detectWebGL2()) {
    return <WebGL2UnsupportedCard className={className} />;
  }

  return (
    <div className={cn("relative h-full w-full", className)}>
      <Canvas
        style={{ width: "100%", height: "100%" }}
        className="[&_canvas]:outline-none [&_canvas:focus-visible:not([data-pointer-focus])]:[outline:2px_solid_hsl(var(--ring))] [&_canvas:focus-visible:not([data-pointer-focus])]:outline-offset-[-2px]"
        camera={{
          fov: 35,
          position: [0, 0, DEFAULT_CAMERA_DISTANCE],
          near: 0.1,
          far: 500000,
        }}
        frameloop={sceneVisible ? "demand" : "never"}
        onPointerDown={handlePointerDown}
        onPointerMissed={handlePointerMissed}
        onDoubleClick={handleDoubleClick}
        onCreated={({ gl }) => {
          sceneGlElement.current = gl.domElement;
          watchCurrentSceneGl();
        }}
      >
        {children}
      </Canvas>

      <PlayingStepName />
      <CanvasContextMenu />
    </div>
  );
};
