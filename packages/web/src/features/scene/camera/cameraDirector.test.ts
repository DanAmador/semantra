import { OrthographicCamera, PerspectiveCamera, Sphere, Vector3 } from "three";
import { describe, expect, it, vi } from "vitest";

import { createCameraDirector } from "./cameraDirector";
import { frameIntoFreeArea } from "./freeAreaFraming";
import { attachUserGestureTracking, attachUserGestureTrackingToStore } from "./userGestureTracking";

import type { FramingInsets } from "@/shared/types/camera";
import type { CameraControlsImpl } from "@/shared/types/cameraControls";

/** Mirrors `camera-controls`' real event shape, so the gesture-latch tests
 * below drive the counter through the REAL `attachUserGestureTracking`
 * module (fix round 3 instruction) rather than holding a closure flag true. */
class FakeCameraControlsEmitter {
  private listeners = new Map<string, Set<() => void>>();
  addEventListener(type: string, listener: () => void) {
    (this.listeners.get(type) ?? this.listeners.set(type, new Set()).get(type)!).add(listener);
  }
  removeEventListener(type: string, listener: () => void) {
    this.listeners.get(type)?.delete(listener);
  }
  dispatch(type: string) {
    for (const listener of this.listeners.get(type) ?? []) listener();
  }
}

const makeControls = (camera: PerspectiveCamera | OrthographicCamera) => {
  const controls = {
    camera,
    distance: 1000,
    minDistance: 0,
    maxDistance: Number.POSITIVE_INFINITY,
    isOrthographicCamera: () => camera instanceof OrthographicCamera,
    isPerspectiveCamera: () => camera instanceof PerspectiveCamera,
    getPosition: (out: Vector3) => out.copy(camera.position),
    getTarget: (out: Vector3) => out.set(0, 0, 0),
    // camera-controls' own formula (landscape: the vertical fov).
    getDistanceToFitSphere: (radius: number) =>
      radius / Math.sin(((camera as PerspectiveCamera).fov * Math.PI) / 360),
    setLookAt: vi.fn().mockResolvedValue(undefined),
    setOrbitPoint: vi.fn(),
    update: vi.fn(),
    fitToSphere: vi.fn().mockResolvedValue(undefined),
    zoomTo: vi.fn().mockResolvedValue(undefined),
    moveTo: vi.fn().mockResolvedValue(undefined),
    dollyTo: vi.fn().mockResolvedValue(undefined),
    setFocalOffset: vi.fn().mockResolvedValue(undefined),
  };
  return controls as unknown as CameraControlsImpl & {
    setLookAt: typeof controls.setLookAt;
    fitToSphere: typeof controls.fitToSphere;
    zoomTo: typeof controls.zoomTo;
    moveTo: typeof controls.moveTo;
    dollyTo: typeof controls.dollyTo;
    setFocalOffset: typeof controls.setFocalOffset;
    setOrbitPoint: typeof controls.setOrbitPoint;
  };
};

/** An open right dock (a third of the width) and the bottom console. */
const INSETS: FramingInsets = { top: 0, right: 1 / 3, bottom: 0.2, left: 0 };

const makeRef = (controls: CameraControlsImpl) => ({ current: controls });

/** A promise the test resolves by hand, standing in for a camera-controls
 * transition that only settles on its next `rest` event. */
const deferred = () => {
  let resolve: () => void = () => {};
  const promise = new Promise<void>((r) => {
    resolve = r;
  });
  return { promise, resolve };
};

describe("createCameraDirector — focusAndFrameSphere frames into the free area (#108)", () => {
  it("fits into the free area in ONE leg: slides to the centre, dollies and offsets together", async () => {
    const camera = new PerspectiveCamera(35, 16 / 9);
    const controls = makeControls(camera);
    const director = createCameraDirector(makeRef(controls));
    const sphere = new Sphere(new Vector3(5, 6, 7), 100);

    await director.focusAndFrameSphere({ x: 5, y: 6, z: 7 }, sphere, {
      insets: INSETS,
      enableTransition: false,
    });

    const expected = frameIntoFreeArea({
      fitDistance: controls.getDistanceToFitSphere(100),
      verticalFovDegrees: 35,
      aspect: 16 / 9,
      insets: INSETS,
    });
    expect(controls.fitToSphere).not.toHaveBeenCalled();
    expect(controls.moveTo).toHaveBeenCalledWith(5, 6, 7, false);
    expect(controls.dollyTo).toHaveBeenCalledWith(expected.distance, false);
    expect(controls.setFocalOffset).toHaveBeenCalledWith(expected.focalOffset.x, expected.focalOffset.y, 0, false);
    // Right dock: the camera shifts right, so the graph lands left of centre.
    // Bottom console: the camera shifts down (camera-controls' y), so it lands higher.
    expect(expected.focalOffset.x).toBeGreaterThan(0);
    expect(expected.focalOffset.y).toBeGreaterThan(0);
    // The orbit point stays on the framed centre.
    expect(controls.setOrbitPoint).toHaveBeenLastCalledWith(5, 6, 7);
  });

  it("clamps the distance to the controls' limits before working out the offset", async () => {
    const camera = new PerspectiveCamera(35, 16 / 9);
    const controls = makeControls(camera);
    controls.maxDistance = 150;
    const director = createCameraDirector(makeRef(controls));

    await director.focusAndFrameSphere(
      { x: 0, y: 0, z: 0 },
      new Sphere(new Vector3(0, 0, 0), 100),
      { insets: INSETS, enableTransition: false }
    );

    const halfHeight = 150 * Math.tan((35 * Math.PI) / 360);
    expect(controls.dollyTo).toHaveBeenCalledWith(150, false);
    expect(controls.setFocalOffset.mock.calls[0][0]).toBeCloseTo((1 / 3) * halfHeight * (16 / 9), 6);
  });

  it("never stands farther than maxDistance, so a close-up on a node does not back the camera off", async () => {
    const camera = new PerspectiveCamera(35, 16 / 9);
    const controls = makeControls(camera);
    const director = createCameraDirector(makeRef(controls));

    await director.focusAndFrameSphere(
      { x: 0, y: 0, z: 0 },
      new Sphere(new Vector3(0, 0, 0), 100),
      { insets: INSETS, enableTransition: false, maxDistance: 120 }
    );

    expect(controls.getDistanceToFitSphere(100)).toBeGreaterThan(120);
    expect(controls.dollyTo).toHaveBeenCalledWith(120, false);
  });

  it("without insets, dollies back in when the fit lands farther than maxDistance", async () => {
    const camera = new PerspectiveCamera(35, 16 / 9);
    const controls = makeControls(camera);
    const director = createCameraDirector(makeRef(controls));

    await director.focusAndFrameSphere(
      { x: 0, y: 0, z: 0 },
      new Sphere(new Vector3(0, 0, 0), 100),
      { enableTransition: false, maxDistance: 120 }
    );

    expect(controls.fitToSphere).toHaveBeenCalledTimes(1);
    expect(controls.dollyTo).toHaveBeenCalledWith(120, false);
  });

  it("frames exactly as before when nothing covers the canvas (no insets given)", async () => {
    const camera = new PerspectiveCamera(35, 16 / 9);
    const controls = makeControls(camera);
    const director = createCameraDirector(makeRef(controls));

    await director.focusAndFrameSphere(
      { x: 0, y: 0, z: 0 },
      new Sphere(new Vector3(0, 0, 0), 100)
    );

    expect(controls.fitToSphere).toHaveBeenCalledTimes(1);
    expect(controls.setFocalOffset).not.toHaveBeenCalled();
    expect(controls.moveTo).not.toHaveBeenCalled();
  });

  it("frames exactly as before when every inset is zero", async () => {
    const camera = new PerspectiveCamera(35, 16 / 9);
    const controls = makeControls(camera);
    const director = createCameraDirector(makeRef(controls));

    await director.focusAndFrameSphere(
      { x: 0, y: 0, z: 0 },
      new Sphere(new Vector3(0, 0, 0), 100),
      { insets: { top: 0, right: 0, bottom: 0, left: 0 } }
    );

    expect(controls.fitToSphere).toHaveBeenCalledTimes(1);
    expect(controls.setFocalOffset).not.toHaveBeenCalled();
  });

  it("a controls instance on an orthographic camera fits the whole canvas, as before", async () => {
    // Not the app's setup (camera-controls always drives the perspective
    // camera, and the orthographic lens mirrors it), kept working anyway.
    const camera = new OrthographicCamera(-1, 1, 1, -1);
    const controls = makeControls(camera);
    const director = createCameraDirector(makeRef(controls));

    await director.focusAndFrameSphere(
      { x: 0, y: 0, z: 0 },
      new Sphere(new Vector3(0, 0, 0), 100),
      { insets: INSETS }
    );

    expect(controls.fitToSphere).toHaveBeenCalledTimes(1);
    expect(controls.setFocalOffset).not.toHaveBeenCalled();
  });
});

describe("createCameraDirector — generation token (fix round 1, finding 5)", () => {
  it("does not apply an OLDER call's tail once a NEWER call has started, even if the older's fitToSphere resolves later", async () => {
    const camera = new PerspectiveCamera(35, 16 / 9);
    const controls = makeControls(camera);
    const director = createCameraDirector(makeRef(controls));

    let resolveFirstFit: () => void = () => {};
    const firstFitPromise = new Promise<void>((resolve) => {
      resolveFirstFit = resolve;
    });
    controls.fitToSphere.mockImplementationOnce(() => firstFitPromise);

    // Older call ("A"): starts first, but its fitToSphere is stuck.
    const callA = director.focusAndFrameSphere(
      { x: 0, y: 0, z: 0 },
      new Sphere(new Vector3(0, 0, 0), 100),
      { enableTransition: false }
    );
    // Let A actually reach (and park inside) fitToSphere before B starts.
    // Since fix round 4 a newer call arriving during A's FIRST leg stops A
    // before it ever issues fitToSphere, which is a different scenario.
    for (let i = 0; i < 20 && controls.fitToSphere.mock.calls.length === 0; i++) {
      await Promise.resolve();
    }
    expect(controls.fitToSphere).toHaveBeenCalledTimes(1); // sanity: A is parked inside fitToSphere
    // Newer call ("B"): starts while A is still stuck, resolves normally.
    const callB = director.focusAndFrameSphere(
      { x: 10, y: 0, z: 0 },
      new Sphere(new Vector3(10, 0, 0), 50),
      { enableTransition: false }
    );

    await callB;
    // Only NOW let A's fitToSphere resolve — after B has already landed.
    resolveFirstFit();
    await callA;

    // The tail's `setOrbitPoint(tgt.x, tgt.y, tgt.z)` call — which comes
    // AFTER the generation check — must reflect B's target, not A's stale one
    // landing after the fact. `focusTargetWithControls`'s OWN early, ungated
    // `setOrbitPoint` runs once per call: A's first leg, B's first leg and
    // B's tail make three; A's tail would be a fourth.
    expect(controls.setOrbitPoint).toHaveBeenCalledTimes(3);
    expect(controls.setOrbitPoint).toHaveBeenLastCalledWith(10, 0, 0);
  });

  it("an older call whose first leg is still animating never issues its fitToSphere once a newer call starts (fix round 4)", async () => {
    const camera = new PerspectiveCamera(35, 16 / 9);
    const controls = makeControls(camera);
    const director = createCameraDirector(makeRef(controls));
    const firstLegA = deferred();
    controls.setLookAt.mockImplementationOnce(() => firstLegA.promise);

    const callA = director.focusAndFrameSphere(
      { x: 0, y: 0, z: 0 },
      new Sphere(new Vector3(0, 0, 0), 100)
    );
    await director.focusAndFrameSphere(
      { x: 10, y: 0, z: 0 },
      new Sphere(new Vector3(10, 0, 0), 50)
    );
    firstLegA.resolve();
    await callA;

    expect(controls.fitToSphere).toHaveBeenCalledTimes(1); // B's only
    expect(controls.fitToSphere.mock.calls[0][0].radius).toBe(50);
  });

  it("an older call never lands its free-area fit once a newer call starts (#108)", async () => {
    const camera = new PerspectiveCamera(35, 16 / 9);
    const controls = makeControls(camera);
    const director = createCameraDirector(makeRef(controls));
    const firstLegA = deferred();
    controls.setLookAt.mockImplementationOnce(() => firstLegA.promise);

    const callA = director.focusAndFrameSphere(
      { x: 0, y: 0, z: 0 },
      new Sphere(new Vector3(0, 0, 0), 100),
      { insets: INSETS }
    );
    await director.focusAndFrameSphere(
      { x: 10, y: 0, z: 0 },
      new Sphere(new Vector3(10, 0, 0), 50),
      { insets: INSETS }
    );
    firstLegA.resolve();
    await callA;

    // B's only: two overlapping offsets never stack.
    expect(controls.moveTo).toHaveBeenCalledTimes(1);
    expect(controls.moveTo).toHaveBeenCalledWith(10, 0, 0, true);
    expect(controls.setFocalOffset).toHaveBeenCalledTimes(1);
  });

  it("still applies a call's tail normally when nothing supersedes it (no regression for the common, non-overlapping case)", async () => {
    const camera = new PerspectiveCamera(35, 16 / 9);
    const controls = makeControls(camera);
    const director = createCameraDirector(makeRef(controls));

    await director.focusAndFrameSphere(
      { x: 5, y: 0, z: 0 },
      new Sphere(new Vector3(5, 0, 0), 100),
      { insets: INSETS }
    );

    expect(controls.setFocalOffset).toHaveBeenCalledTimes(1);
    expect(controls.setOrbitPoint).toHaveBeenLastCalledWith(5, 0, 0);
  });

  it("re-checks the generation AFTER the free-area fit resolves, before setOrbitPoint/update (fix round 2 minor)", async () => {
    const camera = new PerspectiveCamera(35, 16 / 9);
    const controls = makeControls(camera);
    const director = createCameraDirector(makeRef(controls));

    const firstFit = deferred();
    controls.moveTo.mockImplementationOnce(() => firstFit.promise);

    // A's first leg resolves normally, but its fit is stuck.
    const callA = director.focusAndFrameSphere(
      { x: 0, y: 0, z: 0 },
      new Sphere(new Vector3(0, 0, 0), 100),
      { insets: INSETS, enableTransition: false }
    );
    // Give A's microtasks turns so it actually reaches (and issues) its fit
    // before B starts. Polls rather than a fixed count, so this doesn't
    // depend on the exact internal await depth.
    for (let i = 0; i < 20 && controls.moveTo.mock.calls.length === 0; i++) {
      await Promise.resolve();
    }
    expect(controls.moveTo).toHaveBeenCalledTimes(1); // sanity: A really is stuck inside its fit now

    const callB = director.focusAndFrameSphere(
      { x: 10, y: 0, z: 0 },
      new Sphere(new Vector3(10, 0, 0), 50),
      { insets: INSETS, enableTransition: false }
    );
    await callB;
    controls.setOrbitPoint.mockClear();
    firstFit.resolve();
    await callA;

    // A's fit DID start (it was already in flight when B started — only the
    // TAIL steps after it are gated), but A's setOrbitPoint/update must not
    // apply once superseded.
    expect(controls.setOrbitPoint).not.toHaveBeenCalled();
  });
});

describe("createCameraDirector — gesture-start latch (fix round 3, OPEN 1(b))", () => {
  /** Wires the REAL `attachUserGestureTracking` to a fake emitter and a
   * `getGestureGeneration` reader, exactly as `CameraProvider.tsx` wires the
   * real one to the real store — so these tests drive the counter through
   * the real tracking module, not a closure flag held true. */
  const makeGestureSource = () => {
    const emitter = new FakeCameraControlsEmitter();
    let gestureGeneration = 0;
    const detach = attachUserGestureTracking(emitter, {
      onActiveChange: () => {},
      onGestureStart: () => {
        gestureGeneration += 1;
      },
    });
    return {
      emitter,
      detach,
      getGestureGeneration: () => gestureGeneration,
    };
  };

  it("stops the tail if a drag starts AND FULLY ENDS while the fit is still resolving (the case a live check misses)", async () => {
    // camera-controls resolves a fit's promises only on its next 'rest'
    // event, which can fire well AFTER controlend (the camera coasts, or
    // damping delays rest further) — by then, a LIVE active/inactive check
    // would already read back false, as if nothing had happened. Only a
    // latch that compares against the generation captured at chain-start
    // catches this.
    const camera = new PerspectiveCamera(35, 16 / 9);
    const controls = makeControls(camera);
    const { emitter, detach, getGestureGeneration } = makeGestureSource();

    const fit = deferred();
    controls.moveTo.mockImplementationOnce(() => fit.promise);

    const director = createCameraDirector(makeRef(controls), { getGestureGeneration });

    const call = director.focusAndFrameSphere(
      { x: 0, y: 0, z: 0 },
      new Sphere(new Vector3(0, 0, 0), 100),
      { insets: INSETS, enableTransition: false }
    );

    // The full gesture happens and ENDS while the fit is still pending.
    emitter.dispatch("controlstart");
    emitter.dispatch("control");
    emitter.dispatch("controlend");

    fit.resolve(); // only NOW does 'rest' fire and the fit resolve
    await call;

    // Only the first leg's own re-anchor and update ran; the tail did not.
    expect(controls.setOrbitPoint).toHaveBeenCalledTimes(1);
    expect(controls.update).toHaveBeenCalledTimes(1);
    detach();
  });

  it("stops the tail for a wheel gesture that starts and cools down entirely during the resolving fit", async () => {
    const camera = new PerspectiveCamera(35, 16 / 9);
    const controls = makeControls(camera);
    const { emitter, detach, getGestureGeneration } = makeGestureSource();

    let resolveFit: () => void = () => {};
    const fitPromise = new Promise<void>((resolve) => {
      resolveFit = resolve;
    });
    controls.fitToSphere.mockImplementationOnce(() => fitPromise);

    const director = createCameraDirector(makeRef(controls), { getGestureGeneration });

    const call = director.focusAndFrameSphere(
      { x: 0, y: 0, z: 0 },
      new Sphere(new Vector3(0, 0, 0), 100),
      { enableTransition: false }
    );

    emitter.dispatch("control"); // a wheel tick — bumps the generation once

    resolveFit();
    await call;

    expect(controls.setOrbitPoint).toHaveBeenCalledTimes(1);
    expect(controls.update).toHaveBeenCalledTimes(1);
    detach();
  });

  it("still runs normally when no gesture happens at all", async () => {
    const camera = new PerspectiveCamera(35, 16 / 9);
    const controls = makeControls(camera);
    const { detach, getGestureGeneration } = makeGestureSource();
    const director = createCameraDirector(makeRef(controls), { getGestureGeneration });

    await director.focusAndFrameSphere(
      { x: 0, y: 0, z: 0 },
      new Sphere(new Vector3(0, 0, 0), 100),
      { insets: INSETS }
    );

    expect(controls.setFocalOffset).toHaveBeenCalledTimes(1);
    expect(controls.update).toHaveBeenCalledTimes(2); // the first leg's, then the tail's
    detach();
  });

  it("does not fire falsely for a gesture that already fully ended BEFORE the chain even started", async () => {
    // The generation is captured fresh at chain-start; a gesture that
    // happened and ended earlier must not still block a later, unrelated
    // chain — this is not a permanent trip switch, only a per-chain latch.
    const camera = new PerspectiveCamera(35, 16 / 9);
    const controls = makeControls(camera);
    const { emitter, detach, getGestureGeneration } = makeGestureSource();

    emitter.dispatch("controlstart");
    emitter.dispatch("controlend");

    const director = createCameraDirector(makeRef(controls), { getGestureGeneration });
    await director.focusAndFrameSphere(
      { x: 0, y: 0, z: 0 },
      new Sphere(new Vector3(0, 0, 0), 100),
      { insets: INSETS }
    );

    expect(controls.setFocalOffset).toHaveBeenCalledTimes(1);
    expect(controls.update).toHaveBeenCalledTimes(2);
    detach();
  });
});

describe("createCameraDirector — gesture latch covers EVERY leg, not just the tail (fix round 4)", () => {
  // camera-controls 3.1.2 stops a running transition on controlstart, and the
  // first leg's setLookAt promise only resolves on the next 'rest' after the
  // user lets go. Anything the chain issues after that lands on top of the
  // pose the user just chose. These drive the REAL tracking module wired to
  // the REAL store (exactly as CameraProvider wires it) and let the director
  // read its default gestureGeneration source.

  it("never calls fitToSphere if a drag starts and ends while the first leg (setLookAt) is still pending", async () => {
    const camera = new PerspectiveCamera(35, 16 / 9);
    const controls = makeControls(camera);
    const emitter = new FakeCameraControlsEmitter();
    const detach = attachUserGestureTrackingToStore(emitter);
    const firstLeg = deferred();
    controls.setLookAt.mockImplementationOnce(() => firstLeg.promise);

    const director = createCameraDirector(makeRef(controls));
    const call = director.focusAndFrameSphere(
      { x: 0, y: 0, z: 0 },
      new Sphere(new Vector3(0, 0, 0), 100),
      { insets: INSETS, enableTransition: true }
    );

    emitter.dispatch("controlstart");
    emitter.dispatch("control");
    emitter.dispatch("controlend");
    firstLeg.resolve(); // 'rest' after the user let go

    await call;

    expect(controls.fitToSphere).not.toHaveBeenCalled();
    expect(controls.moveTo).not.toHaveBeenCalled();
    expect(controls.setFocalOffset).not.toHaveBeenCalled();
    detach();
  });

  it("orthographic: never applies the relative zoomTo if a wheel gesture happens while fitToSphere is pending", async () => {
    // zoomTo(camera.zoom * ratio) is RELATIVE: run after a user wheel zoom it
    // stacks on top of the zoom the user just picked.
    const camera = new OrthographicCamera(-1, 1, 1, -1);
    const controls = makeControls(camera);
    const emitter = new FakeCameraControlsEmitter();
    const detach = attachUserGestureTrackingToStore(emitter);
    const fitLeg = deferred();
    controls.fitToSphere.mockImplementationOnce(() => fitLeg.promise);

    const director = createCameraDirector(makeRef(controls));
    const call = director.focusAndFrameSphere(
      { x: 0, y: 0, z: 0 },
      new Sphere(new Vector3(0, 0, 0), 100),
      { ratio: 0.7 }
    );
    for (let i = 0; i < 20 && controls.fitToSphere.mock.calls.length === 0; i++) {
      await Promise.resolve();
    }
    expect(controls.fitToSphere).toHaveBeenCalledTimes(1); // sanity: parked inside fitToSphere

    emitter.dispatch("control"); // a wheel tick (camera-controls never brackets wheel)
    fitLeg.resolve();
    await call;

    expect(controls.zoomTo).not.toHaveBeenCalled();
    detach();
  });

  it("orthographic: still applies the zoom ratio when nothing interrupts", async () => {
    const camera = new OrthographicCamera(-1, 1, 1, -1);
    camera.zoom = 2;
    const controls = makeControls(camera);
    const director = createCameraDirector(makeRef(controls));

    await director.focusAndFrameSphere(
      { x: 0, y: 0, z: 0 },
      new Sphere(new Vector3(0, 0, 0), 100),
      { ratio: 0.5, enableTransition: false }
    );

    expect(controls.zoomTo).toHaveBeenCalledWith(1, false);
  });
});

describe("createCameraDirector — supersedeFocus (fix round 4, explicit Fit)", () => {
  it("stops an in-flight chain before its next leg: a Fit mid-animation is not undone by the frame's fitToSphere", async () => {
    const camera = new PerspectiveCamera(35, 16 / 9);
    const controls = makeControls(camera);
    const firstLeg = deferred();
    controls.setLookAt.mockImplementationOnce(() => firstLeg.promise);

    const director = createCameraDirector(makeRef(controls));
    const call = director.focusAndFrameSphere(
      { x: 0, y: 0, z: 0 },
      new Sphere(new Vector3(0, 0, 0), 100),
      { insets: INSETS }
    );

    director.supersedeFocus();
    firstLeg.resolve();
    await call;

    expect(controls.fitToSphere).not.toHaveBeenCalled();
    expect(controls.moveTo).not.toHaveBeenCalled();
    expect(controls.setFocalOffset).not.toHaveBeenCalled();
  });

  it("does not block a chain that starts AFTER the supersede", async () => {
    const camera = new PerspectiveCamera(35, 16 / 9);
    const controls = makeControls(camera);
    const director = createCameraDirector(makeRef(controls));

    director.supersedeFocus();
    await director.focusAndFrameSphere(
      { x: 0, y: 0, z: 0 },
      new Sphere(new Vector3(0, 0, 0), 100)
    );

    expect(controls.fitToSphere).toHaveBeenCalledTimes(1);
    expect(controls.update).toHaveBeenCalledTimes(2);
  });
});

describe("createCameraDirector — synchronous minDistanceOverride (fix round 3 minor)", () => {
  it("applies minDistanceOverride to controls.minDistance BEFORE fitToSphere is called", async () => {
    // useCameraConstraints only updates minDistance on its own useFrame,
    // which can run AFTER fitToSphere already resolved (especially under
    // reduced motion, with no animation to buy time for that next frame) —
    // so the director must apply an override synchronously, not rely on the
    // constraint hook's next tick.
    const camera = new PerspectiveCamera(35, 16 / 9);
    const controls = makeControls(camera);
    controls.minDistance = 5100; // stale whole-graph floor from before this fit
    let minDistanceWhenFitCalled: number | undefined;
    controls.fitToSphere.mockImplementationOnce(() => {
      minDistanceWhenFitCalled = controls.minDistance;
      return Promise.resolve();
    });

    const director = createCameraDirector(makeRef(controls));
    await director.focusAndFrameSphere(
      { x: 0, y: 0, z: 0 },
      new Sphere(new Vector3(0, 0, 0), 60),
      { minDistanceOverride: 2 }
    );

    expect(minDistanceWhenFitCalled).toBe(2);
  });

  it("leaves minDistance untouched when no override is given", async () => {
    const camera = new PerspectiveCamera(35, 16 / 9);
    const controls = makeControls(camera);
    controls.minDistance = 5100;

    const director = createCameraDirector(makeRef(controls));
    await director.focusAndFrameSphere(
      { x: 0, y: 0, z: 0 },
      new Sphere(new Vector3(0, 0, 0), 60)
    );

    expect(controls.minDistance).toBe(5100);
  });
});

/** A controls fake that keeps a real focal offset and a current/end pair for the pose. */
const makeFocalControls = () => {
  const camera = new PerspectiveCamera(35, 16 / 9);
  const base = makeControls(camera);
  const state = { focal: new Vector3(), moving: false };
  const extra = {
    getFocalOffset: (out: Vector3) => out.copy(state.focal),
    setFocalOffset: vi.fn(async (x: number, y: number, z: number) => {
      state.focal.set(x, y, z);
    }),
    // The end pose differs from the current one while a transition runs.
    getPosition: (out: Vector3, end?: boolean) => out.set(end && state.moving ? 5 : 0, 0, 0),
  };
  Object.assign(base, extra);
  return { controls: base as typeof base & typeof extra, state };
};

describe("createCameraDirector — inspector focal shift (audit F8)", () => {
  it("shifts the focal offset by dx and leaves the orbit target alone", async () => {
    const { controls, state } = makeFocalControls();
    state.focal.set(2, 3, 0);
    const director = createCameraDirector(makeRef(controls));
    await director.shiftFocalOffset(10, true);
    expect(controls.setFocalOffset).toHaveBeenCalledWith(12, 3, 0, true);
    expect(controls.moveTo).not.toHaveBeenCalled();
  });

  it("restores the offset it added when the inspector closes", async () => {
    const { controls, state } = makeFocalControls();
    state.focal.set(2, 3, 0);
    const director = createCameraDirector(makeRef(controls));
    await director.shiftFocalOffset(10, true);
    await director.shiftFocalOffset(5, true);
    await director.restoreFocalShift(true);
    expect(controls.setFocalOffset).toHaveBeenLastCalledWith(2, 3, 0, true);
    // Nothing left to restore.
    controls.setFocalOffset.mockClear();
    await director.restoreFocalShift(true);
    expect(controls.setFocalOffset).not.toHaveBeenCalled();
  });

  it("does not fight a later frame that set its own focal offset", async () => {
    const { controls, state } = makeFocalControls();
    const director = createCameraDirector(makeRef(controls));
    await director.shiftFocalOffset(10, true);
    state.focal.set(40, 7, 0); // Fit / fly-to
    controls.setFocalOffset.mockClear();
    await director.restoreFocalShift(true);
    expect(controls.setFocalOffset).not.toHaveBeenCalled();
    expect(state.focal.x).toBe(40);
  });

  it("a shift after a stale one starts from the frame's own offset", async () => {
    const { controls, state } = makeFocalControls();
    const director = createCameraDirector(makeRef(controls));
    await director.shiftFocalOffset(10, true);
    state.focal.set(40, 0, 0);
    await director.shiftFocalOffset(3, true);
    await director.restoreFocalShift(true);
    expect(state.focal.x).toBe(40);
  });
});

describe("createCameraDirector — isMoving (audit F8)", () => {
  it("is false at rest and true while the pose is still travelling to its end", () => {
    const { controls, state } = makeFocalControls();
    const director = createCameraDirector(makeRef(controls));
    expect(director.isMoving()).toBe(false);
    state.moving = true;
    expect(director.isMoving()).toBe(true);
  });

  it("is true while a focus chain runs, and false once it ends", async () => {
    const { controls } = makeFocalControls();
    const pending = deferred();
    controls.setLookAt.mockReturnValue(pending.promise);
    const director = createCameraDirector(makeRef(controls));
    const chain = director.focusAndFrameSphere({ x: 0, y: 0, z: 0 }, new Sphere(new Vector3(), 10));
    expect(director.isMoving()).toBe(true);
    pending.resolve();
    await chain;
    expect(director.isMoving()).toBe(false);
  });
});
