// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { PerspectiveCamera, Sphere, Vector3 } from "three";
import { afterEach, describe, expect, it, vi } from "vitest";

import { MIN_ZOOM_DISTANCE } from "@/features/scene/camera/cameraDistanceLimits";
import { maxDistanceForRadius } from "@/features/scene/camera/maxDistanceForRadius";
import { minDistanceForRegionRadius } from "@/features/scene/camera/regionMinDistance";
import type { GraphProjectionRuntime } from "@/features/scene/graph/runtime/GraphProjectionRuntime";
import { GraphProjectionRuntimeProvider } from "@/features/scene/graph/runtime/GraphProjectionRuntime";
import type { GraphRenderRuntime } from "@/features/scene/graph/runtime/GraphRenderRuntime";
import { GraphRenderRuntimeProvider } from "@/features/scene/graph/runtime/GraphRenderRuntime";
import { useCameraControlsStore } from "@/shared/store/cameraControlsStore";
import type { CameraControlsImpl } from "@/shared/types/cameraControls";

// useCameraConstraints drives its work off useFrame, which needs a real R3F render
// loop we don't have in jsdom. Mirrors usePreventNativeContextMenu.test.tsx's approach:
// stub @react-three/fiber directly and capture the frame callback (including the
// delta arg the hook now uses for frame-rate-independent easing) so the test can step
// frames itself.
let frameCallback: ((delta: number) => void) | null = null;
let cameraStub: unknown = new PerspectiveCamera();

vi.mock("@react-three/fiber", () => ({
  useFrame: (cb: (state: unknown, delta: number) => void) => {
    frameCallback = (delta: number) => cb(undefined, delta);
  },
  useThree: (selector: (state: { camera: unknown }) => unknown) =>
    selector({ camera: cameraStub }),
}));

import { useCameraConstraints } from "./useCameraConstraints";

// 60fps-equivalent step, matching the frame-rate-independent ease's real-time behavior.
const FRAME_DELTA_S = 1 / 60;

const makeControls = (): CameraControlsImpl =>
  ({ minDistance: 0, maxDistance: 0 } as unknown as CameraControlsImpl);

const makeRenderRuntime = (radius: number): GraphRenderRuntime =>
  ({
    nodeStatsRef: {
      current: {
        centroid: new Vector3(),
        center: new Vector3(),
        bounds: new Sphere(new Vector3(), radius),
      },
    },
  }) as unknown as GraphRenderRuntime;

const makeProjectionRuntime = (structureVersion: number): GraphProjectionRuntime =>
  ({
    projectionRef: {
      current: { nodes: [], links: [], structureVersion, topologyVersion: 0 },
    },
  }) as unknown as GraphProjectionRuntime;

const Harness = ({
  renderRuntime,
  projectionRuntime,
}: {
  renderRuntime: GraphRenderRuntime;
  projectionRuntime: GraphProjectionRuntime;
}) => {
  return (
    <GraphRenderRuntimeProvider value={renderRuntime}>
      <GraphProjectionRuntimeProvider value={projectionRuntime}>
        <Probe />
      </GraphProjectionRuntimeProvider>
    </GraphRenderRuntimeProvider>
  );
};

const Probe = () => {
  useCameraConstraints();
  return null;
};

const runFrames = (count: number, delta = FRAME_DELTA_S) => {
  for (let i = 0; i < count; i++) frameCallback?.(delta);
};

describe("useCameraConstraints — dynamic maxDistance clamp (issue #55)", () => {
  afterEach(() => {
    cleanup();
    frameCallback = null;
    cameraStub = new PerspectiveCamera();
    useCameraControlsStore.setState({ cameraControlsRef: null, orbitTarget: null });
  });

  it("derives maxDistance from the bounding-sphere radius instead of a large hardcoded constant", () => {
    const controls = makeControls();
    useCameraControlsStore.setState({ cameraControlsRef: { current: controls }, orbitTarget: null });

    const radius = 50; // a small, 74-node-graph-sized scene
    render(
      <Harness
        renderRuntime={makeRenderRuntime(radius)}
        projectionRuntime={makeProjectionRuntime(0)}
      />
    );

    // Run enough frames for the smoothing ease to converge.
    runFrames(200);

    expect(controls.maxDistance).toBeCloseTo(maxDistanceForRadius(radius), 0);
    expect(controls.maxDistance).toBeLessThan(20000);
  });

  it("snaps to the derived target on the very first frame, without an initial ease-in transient", () => {
    const controls = makeControls();
    useCameraControlsStore.setState({ cameraControlsRef: { current: controls }, orbitTarget: null });

    // A radius below the internal placeholder default (100) — if the first frame
    // eased from that placeholder instead of snapping, this would undershoot.
    const radius = 30;
    render(
      <Harness
        renderRuntime={makeRenderRuntime(radius)}
        projectionRuntime={makeProjectionRuntime(0)}
      />
    );

    frameCallback?.(FRAME_DELTA_S);
    expect(controls.maxDistance).toBe(maxDistanceForRadius(radius));
  });

  it("ignores small (within-hysteresis) radius drift so ordinary physics settling doesn't jitter the ceiling", () => {
    const controls = makeControls();
    useCameraControlsStore.setState({ cameraControlsRef: { current: controls }, orbitTarget: null });

    const renderRuntime = makeRenderRuntime(1000);
    const projectionRuntime = makeProjectionRuntime(0);

    render(<Harness renderRuntime={renderRuntime} projectionRuntime={projectionRuntime} />);
    runFrames(200);
    const before = controls.maxDistance;
    expect(before).toBeCloseTo(maxDistanceForRadius(1000), 0);

    // Physics-settling-sized drift (5%, under the 10% hysteresis band), no structural change.
    renderRuntime.nodeStatsRef.current.bounds.radius = 1050;
    runFrames(30);

    expect(controls.maxDistance).toBeCloseTo(before, 0);
  });

  it("self-corrects the ceiling from a large radius drift even without a fresh structural bump", () => {
    const controls = makeControls();
    useCameraControlsStore.setState({ cameraControlsRef: { current: controls }, orbitTarget: null });

    const renderRuntime = makeRenderRuntime(1000);
    const projectionRuntime = makeProjectionRuntime(0);

    render(<Harness renderRuntime={renderRuntime} projectionRuntime={projectionRuntime} />);
    runFrames(200);
    expect(controls.maxDistance).toBeCloseTo(maxDistanceForRadius(1000), 0);

    // Radius drifts well past the 10% hysteresis band with NO structureVersion bump —
    // the drift check alone must catch this.
    renderRuntime.nodeStatsRef.current.bounds.radius = 2000;
    runFrames(400);

    expect(controls.maxDistance).toBeCloseTo(maxDistanceForRadius(2000), 0);
  });

  it("corrects a shrink once the real radius catches up on a LATER frame than the structureVersion bump (async race, IMPORTANT-1)", () => {
    const controls = makeControls();
    useCameraControlsStore.setState({ cameraControlsRef: { current: controls }, orbitTarget: null });

    const renderRuntime = makeRenderRuntime(5000);
    const projectionRuntime = makeProjectionRuntime(0);

    const { rerender } = render(
      <Harness renderRuntime={renderRuntime} projectionRuntime={projectionRuntime} />
    );
    runFrames(200);
    expect(controls.maxDistance).toBeCloseTo(maxDistanceForRadius(5000), 0);

    // Structural change (e.g. a filter hides most nodes) bumps structureVersion in this
    // tick, but bounds.radius hasn't been refreshed yet — useNodeStatsFrame's throttled,
    // worker-fed update lands on a LATER frame. Radius is deliberately left stale here.
    projectionRuntime.projectionRef.current.structureVersion = 1;
    rerender(<Harness renderRuntime={renderRuntime} projectionRuntime={projectionRuntime} />);
    frameCallback?.(FRAME_DELTA_S);
    // Nothing visibly changed yet — the stale radius was resampled, not the real one.
    expect(controls.maxDistance).toBeCloseTo(maxDistanceForRadius(5000), 0);

    // The real (much smaller) radius arrives several frames later, with NO further
    // structureVersion bump — this must not lock onto the stale 5000 forever.
    runFrames(3);
    renderRuntime.nodeStatsRef.current.bounds.radius = 20;
    runFrames(400);

    expect(controls.maxDistance).toBeCloseTo(maxDistanceForRadius(20), 0);
  });

  it("corrects a growth once the real radius catches up on a LATER frame than the structureVersion bump (async race, IMPORTANT-1)", () => {
    const controls = makeControls();
    useCameraControlsStore.setState({ cameraControlsRef: { current: controls }, orbitTarget: null });

    const renderRuntime = makeRenderRuntime(20);
    const projectionRuntime = makeProjectionRuntime(0);

    const { rerender } = render(
      <Harness renderRuntime={renderRuntime} projectionRuntime={projectionRuntime} />
    );
    runFrames(5);
    expect(controls.maxDistance).toBeCloseTo(maxDistanceForRadius(20), 0);

    // Structural change (e.g. an expand materializes many new nodes) bumps
    // structureVersion, but the new, larger radius hasn't propagated from the async
    // simulation worker into nodeStatsRef yet on this same tick.
    projectionRuntime.projectionRef.current.structureVersion = 1;
    rerender(<Harness renderRuntime={renderRuntime} projectionRuntime={projectionRuntime} />);
    frameCallback?.(FRAME_DELTA_S);
    expect(controls.maxDistance).toBeCloseTo(maxDistanceForRadius(20), 0);

    // The real (much larger) radius arrives on a later frame, with no further version
    // bump — the ceiling must still widen so the user can zoom out to see the new nodes.
    runFrames(3);
    renderRuntime.nodeStatsRef.current.bounds.radius = 5000;
    runFrames(5);

    expect(controls.maxDistance).toBeCloseTo(maxDistanceForRadius(5000), 0);
  });

  it("never jumps maxDistance down in a single frame when the target shrinks (smooth clamp)", () => {
    const controls = makeControls();
    useCameraControlsStore.setState({ cameraControlsRef: { current: controls }, orbitTarget: null });

    const renderRuntime = makeRenderRuntime(5000);
    const projectionRuntime = makeProjectionRuntime(0);

    const { rerender } = render(
      <Harness renderRuntime={renderRuntime} projectionRuntime={projectionRuntime} />
    );
    runFrames(200);
    const largeTarget = maxDistanceForRadius(5000);
    expect(controls.maxDistance).toBeCloseTo(largeTarget, 0);

    // Structural shrink: the graph loses nodes, radius collapses (both land together
    // here — the async-race ordering is covered by the dedicated test above).
    renderRuntime.nodeStatsRef.current.bounds.radius = 10;
    projectionRuntime.projectionRef.current.structureVersion = 1;
    rerender(
      <Harness renderRuntime={renderRuntime} projectionRuntime={projectionRuntime} />
    );

    frameCallback?.(FRAME_DELTA_S);
    const afterOneFrame = controls.maxDistance;
    // One frame in, it should have eased DOWN from the large target, but not
    // collapsed all the way to the tiny new target in a single jump.
    expect(afterOneFrame).toBeLessThan(largeTarget);
    expect(afterOneFrame).toBeGreaterThan(maxDistanceForRadius(10) * 1.5);

    runFrames(400);
    expect(controls.maxDistance).toBeCloseTo(maxDistanceForRadius(10), 0);
  });

  it("eases at the same real-time rate regardless of frame rate (frame-rate independence)", () => {
    // Both per-frame deltas stay under the hook's 0.05s single-step cap, so the cap
    // itself doesn't distort the comparison — only the ease math is under test.
    const SLOW_FRAME_DELTA_S = 1 / 30; // ~33ms/frame (30fps)
    const FAST_FRAME_DELTA_S = 1 / 120; // ~8ms/frame (120fps)
    const TOTAL_TIME_S = 0.3;

    const controlsSlow = makeControls();
    const renderRuntimeSlow = makeRenderRuntime(5000);
    const projectionRuntimeSlow = makeProjectionRuntime(0);

    useCameraControlsStore.setState({ cameraControlsRef: { current: controlsSlow }, orbitTarget: null });
    const { rerender, unmount } = render(
      <Harness renderRuntime={renderRuntimeSlow} projectionRuntime={projectionRuntimeSlow} />
    );
    runFrames(1); // first-frame snap to the initial (large) target
    renderRuntimeSlow.nodeStatsRef.current.bounds.radius = 10;
    projectionRuntimeSlow.projectionRef.current.structureVersion = 1;
    rerender(
      <Harness renderRuntime={renderRuntimeSlow} projectionRuntime={projectionRuntimeSlow} />
    );
    // Advance exactly TOTAL_TIME_S of real time in coarse (~30fps) steps.
    runFrames(TOTAL_TIME_S / SLOW_FRAME_DELTA_S, SLOW_FRAME_DELTA_S);
    const slowResult = controlsSlow.maxDistance;
    unmount();

    const controlsFast = makeControls();
    const renderRuntimeFast = makeRenderRuntime(5000);
    const projectionRuntimeFast = makeProjectionRuntime(0);
    useCameraControlsStore.setState({ cameraControlsRef: { current: controlsFast }, orbitTarget: null });
    const { rerender: rerenderFast } = render(
      <Harness renderRuntime={renderRuntimeFast} projectionRuntime={projectionRuntimeFast} />
    );
    runFrames(1);
    renderRuntimeFast.nodeStatsRef.current.bounds.radius = 10;
    projectionRuntimeFast.projectionRef.current.structureVersion = 1;
    rerenderFast(
      <Harness renderRuntime={renderRuntimeFast} projectionRuntime={projectionRuntimeFast} />
    );
    // Advance the SAME real time, but in fine (~120fps) steps.
    runFrames(TOTAL_TIME_S / FAST_FRAME_DELTA_S, FAST_FRAME_DELTA_S);
    const fastResult = controlsFast.maxDistance;

    // Neither path has fully converged yet (still easing), so this is a genuine
    // mid-ease comparison, not two paths that both already snapped to the target.
    expect(slowResult).toBeGreaterThan(maxDistanceForRadius(10) + 1);
    // Same elapsed real time should land at (approximately) the same eased value,
    // independent of how many discrete frames it took to get there.
    expect(fastResult).toBeCloseTo(slowResult, 0);
  });
});

describe("useCameraConstraints — minDistance relax for orbitTarget kind (controller ruling, fix round 2)", () => {
  afterEach(() => {
    cleanup();
    frameCallback = null;
    cameraStub = new PerspectiveCamera();
    useCameraControlsStore.setState({ cameraControlsRef: null, orbitTarget: null });
  });

  it("relaxes minDistance to the close-up value for a single-node focus (existing behavior)", () => {
    const controls = makeControls();
    useCameraControlsStore.setState({
      cameraControlsRef: { current: controls },
      orbitTarget: { kind: "node", nodeId: "n1", position: { x: 0, y: 0, z: 0 } },
    });

    render(
      <Harness renderRuntime={makeRenderRuntime(5000)} projectionRuntime={makeProjectionRuntime(0)} />
    );
    runFrames(1);

    expect(controls.minDistance).toBe(2);
  });

  it("relaxes minDistance PROPORTIONATELY to the region's own radius (fix round 3: was a flat 2, ignoring the carried radius)", () => {
    // Before fix round 2, a `focusNodes` call cleared orbitTarget to null,
    // which fell into the whole-graph-radius branch below — clamping
    // fitToSphere's dolly to `liveRadius + 100` even for a small subset of a
    // much bigger graph (camera-controls clamps fitToSphere's target
    // distance to minDistance). Fix round 2 relaxed "region" the same as
    // "node" (flat 2), but that ignored the radius the target carries and
    // could over-zoom a large region past its own size — fix round 3 scales
    // it via the same `minDistanceForRegionRadius` helper `CameraFocusHandler`
    // uses for the synchronous pre-fit override.
    const controls = makeControls();
    useCameraControlsStore.setState({
      cameraControlsRef: { current: controls },
      orbitTarget: { kind: "region", nodeId: null, position: { x: 0, y: 0, z: 0 }, radius: 60 },
    });

    // A LARGE whole-graph radius, so the bug (falling through to the
    // whole-graph branch) would be obviously wrong here: minDistance would
    // be clamped to ~5100, nowhere near close enough to frame a 60-radius region.
    render(
      <Harness renderRuntime={makeRenderRuntime(5000)} projectionRuntime={makeProjectionRuntime(0)} />
    );
    runFrames(1);

    // (camera-feel pass: never under the shared zoom floor.)
    expect(controls.minDistance).toBe(Math.max(MIN_ZOOM_DISTANCE, minDistanceForRegionRadius(60)));
  });

  it("scales a large region's minDistance with its radius", () => {
    const controls = makeControls();
    useCameraControlsStore.setState({
      cameraControlsRef: { current: controls },
      orbitTarget: { kind: "region", nodeId: null, position: { x: 0, y: 0, z: 0 }, radius: 600 },
    });

    render(
      <Harness renderRuntime={makeRenderRuntime(5000)} projectionRuntime={makeProjectionRuntime(0)} />
    );
    runFrames(1);

    expect(controls.minDistance).toBe(minDistanceForRegionRadius(600));
  });

  it("floors a tiny region's minDistance at the shared zoom floor (camera-feel pass; was 2)", () => {
    const controls = makeControls();
    useCameraControlsStore.setState({
      cameraControlsRef: { current: controls },
      orbitTarget: { kind: "region", nodeId: null, position: { x: 0, y: 0, z: 0 }, radius: 1 },
    });

    render(
      <Harness renderRuntime={makeRenderRuntime(5000)} projectionRuntime={makeProjectionRuntime(0)} />
    );
    runFrames(1);

    expect(controls.minDistance).toBe(MIN_ZOOM_DISTANCE);
  });

  it("with no orbit target, lets the user zoom into the graph (camera-feel pass; was graph radius + 100)", () => {
    const controls = makeControls();
    useCameraControlsStore.setState({
      cameraControlsRef: { current: controls },
      orbitTarget: null,
    });

    render(
      <Harness renderRuntime={makeRenderRuntime(5000)} projectionRuntime={makeProjectionRuntime(0)} />
    );
    runFrames(1);

    // The old "graph radius + 100" (here 5100) stopped every zoom-in a
    // graph radius away from the pivot, so the graph could not be approached.
    expect(controls.minDistance).toBe(MIN_ZOOM_DISTANCE);
  });
});

describe("useCameraConstraints — orthographic lens (camera-feel pass)", () => {
  afterEach(() => {
    cleanup();
    frameCallback = null;
    cameraStub = new PerspectiveCamera();
    useCameraControlsStore.setState({ cameraControlsRef: null, orbitTarget: null });
  });

  it("applies the same zoom floor and graph-sized ceiling as perspective (was -100000 / 100000)", () => {
    // The rendered camera is orthographic; CameraControls still drives a
    // perspective camera, so its distance to the pivot is the zoom level.
    cameraStub = { isPerspectiveCamera: false } as unknown as PerspectiveCamera;
    const controls = makeControls();
    useCameraControlsStore.setState({
      cameraControlsRef: { current: controls },
      orbitTarget: { kind: "region", nodeId: null, position: { x: 0, y: 0, z: 0 }, radius: 300 },
    });

    render(
      <Harness renderRuntime={makeRenderRuntime(500)} projectionRuntime={makeProjectionRuntime(0)} />
    );
    runFrames(1);

    expect(controls.minDistance).toBe(MIN_ZOOM_DISTANCE);
    expect(controls.maxDistance).toBe(maxDistanceForRadius(500));
  });
});
