import { afterEach, describe, expect, it, vi } from "vitest";

import {
  CameraFocusHandler,
  NODE_FOCUS_FALLBACK_RADIUS,
  NODE_FOCUS_RADIUS_MULTIPLIER,
  TIGHT_FRAME_MARGIN,
  type CameraFocusHandlerDeps,
} from "./CameraFocusHandler";

import type { CameraFocusIntent } from "@/features/interaction/intents";
import {
  FRAMING_RADIUS_FLOOR,
  NODE_RADIUS_FRAMING_MULTIPLIER,
  SCENE_RADIUS_FRAMING_FRACTION,
} from "@/features/scene/camera/framingRadius";
import { minDistanceForRegionRadius } from "@/features/scene/camera/regionMinDistance";
import { useSimulationStore, type SimulationNode } from "@/features/scene/graph/simulation/state";
import { getNodePickRadius } from "@/features/scene/graph/view/Graph/Nodes/instancedNodeRaycast";

const makeIntent = (
  target: CameraFocusIntent["target"],
  mode: CameraFocusIntent["mode"] = "manual"
): CameraFocusIntent => ({
  type: "cameraFocus",
  mode,
  target,
  pointer: { id: 1, source: "mouse" },
  timestamp: Date.now(),
  modifiers: { shift: false, ctrl: false, alt: false, meta: false },
});

const makeDeps = (overrides: Partial<CameraFocusHandlerDeps> = {}) => {
  const focusAndFrameSphere = vi.fn().mockResolvedValue(undefined);
  const setOrbitTarget = vi.fn();
  const director = { focusAndFrameSphere } as unknown as NonNullable<
    ReturnType<CameraFocusHandlerDeps["getDirector"]>
  >;

  const deps: CameraFocusHandlerDeps = {
    getDirector: () => director,
    getPosition: () => null,
    getAllNodeIds: () => [],
    setOrbitTarget,
    prefersReducedMotion: () => false,
    ...overrides,
  };

  return { deps, focusAndFrameSphere, setOrbitTarget };
};

describe("CameraFocusHandler", () => {
  it("canHandle claims only cameraFocus intents", () => {
    const { deps } = makeDeps();
    const handler = new CameraFocusHandler(deps);

    expect(handler.canHandle(makeIntent({ type: "centroid" }))).toBe(true);
    expect(
      handler.canHandle({
        type: "clear",
        source: "pointer",
        target: { type: "canvas", id: null },
        pointer: { id: 1, source: "mouse" },
        timestamp: Date.now(),
        modifiers: { shift: false, ctrl: false, alt: false, meta: false },
      })
    ).toBe(false);
  });

  it("a double-click brings the node to the centre, close, and never backs the camera off", () => {
    const positions = new Map([
      ["n1", { x: 5, y: 6, z: 7 }],
      ["n2", { x: 300, y: 0, z: 0 }],
    ]);
    const getControls = vi.fn(() => ({ distance: 4000 }));
    const { deps, focusAndFrameSphere, setOrbitTarget } = makeDeps({
      getPosition: (id) => positions.get(id) ?? null,
      getFramingScale: () => ({ nodeVisualRadius: 12, sceneRadius: 5000 }),
    });
    const director = { focusAndFrameSphere, getControls };
    const handler = new CameraFocusHandler({ ...deps, getDirector: () => director as never });

    const handled = handler.handle(makeIntent({ type: "node", id: "n1" }));

    expect(handled).toBe(true);
    expect(setOrbitTarget).toHaveBeenCalledWith({
      kind: "node",
      nodeId: "n1",
      position: { x: 5, y: 6, z: 7 },
    });
    const [target, sphere, options] = focusAndFrameSphere.mock.calls[0];
    expect(target).toEqual({ x: 5, y: 6, z: 7 });
    // Centred on the node itself, sized to the node and not its neighbours, far under the floor.
    expect(sphere.center.toArray()).toEqual([5, 6, 7]);
    expect(sphere.radius).toBe(12 * NODE_FOCUS_RADIUS_MULTIPLIER);
    expect(sphere.radius).toBeLessThan(FRAMING_RADIUS_FLOOR);
    // Never farther than the camera already is.
    expect(options).toEqual({ enableTransition: true, maxDistance: 4000 });
  });

  it("a node of unknown size gets the default node's close-up radius; no controls means no distance cap", () => {
    const { deps, focusAndFrameSphere } = makeDeps({
      getPosition: (id) => (id === "lonely" ? { x: 10, y: 10, z: 10 } : null),
      getFramingScale: () => ({ nodeVisualRadius: 0, sceneRadius: 0 }),
    });
    const handler = new CameraFocusHandler(deps);

    handler.handle(makeIntent({ type: "node", id: "lonely" }));

    const [, sphere, options] = focusAndFrameSphere.mock.calls[0];
    expect(sphere.radius).toBe(NODE_FOCUS_FALLBACK_RADIUS);
    expect(options).toEqual({ enableTransition: true });
  });

  it("F (a selection) still frames the nodes with their neighbours, at the floor or wider", () => {
    const positions = new Map([
      ["n1", { x: 0, y: 0, z: 0 }],
      ["n2", { x: 300, y: 0, z: 0 }],
      ["n3", { x: 0, y: 300, z: 0 }],
    ]);
    const { deps, focusAndFrameSphere } = makeDeps({
      getPosition: (id) => positions.get(id) ?? null,
    });

    new CameraFocusHandler(deps).handle(makeIntent({ type: "nodes", ids: ["n1", "n2", "n3"] }));

    const [, sphere, options] = focusAndFrameSphere.mock.calls[0];
    for (const position of positions.values()) {
      expect(Math.hypot(position.x - sphere.center.x, position.y - sphere.center.y)).toBeLessThanOrEqual(
        sphere.radius + 1e-6
      );
    }
    expect(sphere.radius).toBeGreaterThan(FRAMING_RADIUS_FLOOR);
    expect(options.maxDistance).toBeUndefined();
  });

  it("frames a tight set (the arrow keys' walk) by its own size with a margin, under the shared floor", () => {
    const positions = new Map([
      ["n1", { x: 0, y: 0, z: 0 }],
      ["n2", { x: 40, y: 0, z: 0 }],
    ]);
    const { deps, focusAndFrameSphere } = makeDeps({
      getPosition: (id) => positions.get(id) ?? null,
      getFramingScale: () => ({ nodeVisualRadius: 5, sceneRadius: 5000 }),
    });

    new CameraFocusHandler(deps).handle(makeIntent({ type: "nodes", ids: ["n1", "n2"], tight: true }));

    const [, sphere] = focusAndFrameSphere.mock.calls[0];
    // The pair's own sphere (radius 20) with the margin: far under the floor and a tenth of the scene.
    expect(sphere.radius).toBeCloseTo(20 * TIGHT_FRAME_MARGIN);
    expect(sphere.radius).toBeLessThan(FRAMING_RADIUS_FLOOR);
  });

  it("frames a tight single node no closer than a focused node's sphere", () => {
    const { deps, focusAndFrameSphere } = makeDeps({
      getPosition: () => ({ x: 0, y: 0, z: 0 }),
      getFramingScale: () => ({ nodeVisualRadius: 12, sceneRadius: 5000 }),
    });
    new CameraFocusHandler(deps).handle(makeIntent({ type: "nodes", ids: ["n1"], tight: true }));
    expect(focusAndFrameSphere.mock.calls[0][1].radius).toBe(12 * NODE_FOCUS_RADIUS_MULTIPLIER);
  });

  it("does nothing when the focused node has no live position", () => {
    const { deps, focusAndFrameSphere, setOrbitTarget } = makeDeps({
      getPosition: () => null,
    });
    const handler = new CameraFocusHandler(deps);

    const handled = handler.handle(makeIntent({ type: "node", id: "gone" }));

    expect(handled).toBe(false);
    expect(focusAndFrameSphere).not.toHaveBeenCalled();
    expect(setOrbitTarget).not.toHaveBeenCalled();
  });

  it("frames every currently-active node and clears orbit target on fit-all", () => {
    const positions = new Map([
      ["n1", { x: -500, y: 0, z: 0 }],
      ["n2", { x: 500, y: 0, z: 0 }],
    ]);
    const { deps, focusAndFrameSphere, setOrbitTarget } = makeDeps({
      getPosition: (id) => positions.get(id) ?? null,
      getAllNodeIds: () => positions.keys(),
    });
    const handler = new CameraFocusHandler(deps);

    const handled = handler.handle(makeIntent({ type: "centroid" }));

    expect(handled).toBe(true);
    expect(setOrbitTarget).toHaveBeenCalledWith(null);
    const [target, sphere] = focusAndFrameSphere.mock.calls[0];
    expect(target.x).toBeCloseTo(0);
    expect(sphere.radius).toBeGreaterThanOrEqual(500);
  });

  it("does nothing for fit-all on an empty scene", () => {
    const { deps, focusAndFrameSphere } = makeDeps({ getAllNodeIds: () => [] });
    const handler = new CameraFocusHandler(deps);

    const handled = handler.handle(makeIntent({ type: "centroid" }));

    expect(handled).toBe(false);
    expect(focusAndFrameSphere).not.toHaveBeenCalled();
  });

  it("frames a bare point with the floor radius (no node ids involved)", () => {
    const { deps, focusAndFrameSphere, setOrbitTarget } = makeDeps();
    const handler = new CameraFocusHandler(deps);

    const handled = handler.handle(
      makeIntent({ type: "point", position: { x: 1, y: 2, z: 3 } })
    );

    expect(handled).toBe(true);
    expect(setOrbitTarget).toHaveBeenCalledWith(null);
    const [target, sphere] = focusAndFrameSphere.mock.calls[0];
    expect(target).toEqual({ x: 1, y: 2, z: 3 });
    expect(sphere.radius).toBe(FRAMING_RADIUS_FLOOR);
  });

  it("jumps instead of easing under prefers-reduced-motion", () => {
    const { deps, focusAndFrameSphere } = makeDeps({
      getPosition: () => ({ x: 0, y: 0, z: 0 }),
      prefersReducedMotion: () => true,
    });
    const handler = new CameraFocusHandler(deps);

    handler.handle(makeIntent({ type: "node", id: "n1" }));

    const [, , options] = focusAndFrameSphere.mock.calls[0];
    expect(options).toEqual({ enableTransition: false });
  });

  it("frames an explicit set of node ids and sets a 'region' orbit target carrying the sphere (task 09 seam; controller ruling fix round 2)", () => {
    const positions = new Map([
      ["a", { x: -200, y: 0, z: 0 }],
      ["b", { x: 200, y: 0, z: 0 }],
      ["c", { x: 0, y: 200, z: 0 }],
    ]);
    const { deps, focusAndFrameSphere, setOrbitTarget } = makeDeps({
      getPosition: (id) => positions.get(id) ?? null,
    });
    const handler = new CameraFocusHandler(deps);

    const handled = handler.handle(makeIntent({ type: "nodes", ids: ["a", "b", "c"] }));

    expect(handled).toBe(true);
    expect(focusAndFrameSphere).toHaveBeenCalledTimes(1);
    const [target, sphere] = focusAndFrameSphere.mock.calls[0];
    expect(target.x).toBeCloseTo(0);
    for (const position of positions.values()) {
      const distance = Math.hypot(
        position.x - sphere.center.x,
        position.y - sphere.center.y,
        position.z - sphere.center.z
      );
      expect(distance).toBeLessThanOrEqual(sphere.radius + 1e-6);
    }
    // A node-SET focus must be able to get close, the same way a single-node
    // focus does — `useCameraConstraints` relaxes `minDistance` for
    // `orbitTarget.kind === "region"`, which needs the sphere it's framing
    // (never the whole-graph radius) to do that without clamping the fit.
    expect(setOrbitTarget).toHaveBeenCalledTimes(1);
    expect(setOrbitTarget).toHaveBeenCalledWith({
      kind: "region",
      nodeId: null,
      position: sphere.center,
      radius: sphere.radius,
    });
    // Fix round 3 minor: applied synchronously via the director (before
    // fitToSphere), not left to useCameraConstraints' next useFrame — under
    // reduced motion there's no animation to buy time for that frame to run.
    const [, , frameOptions] = focusAndFrameSphere.mock.calls[0];
    expect(frameOptions.minDistanceOverride).toBe(minDistanceForRegionRadius(sphere.radius));
  });

  it("skips ids with no live position rather than failing the whole frame", () => {
    const positions = new Map([["a", { x: -100, y: 0, z: 0 }]]);
    const { deps, focusAndFrameSphere } = makeDeps({
      getPosition: (id) => positions.get(id) ?? null,
    });
    const handler = new CameraFocusHandler(deps);

    const handled = handler.handle(
      makeIntent({ type: "nodes", ids: ["a", "not-yet-spawned"] })
    );

    expect(handled).toBe(true);
    expect(focusAndFrameSphere).toHaveBeenCalledTimes(1);
  });

  it("does nothing for an explicit node-id set when none has a live position yet", () => {
    const { deps, focusAndFrameSphere, setOrbitTarget } = makeDeps({
      getPosition: () => null,
    });
    const handler = new CameraFocusHandler(deps);

    const handled = handler.handle(makeIntent({ type: "nodes", ids: ["a", "b"] }));

    expect(handled).toBe(false);
    expect(focusAndFrameSphere).not.toHaveBeenCalled();
    expect(setOrbitTarget).not.toHaveBeenCalled();
  });

  it("does nothing for an empty node-id set", () => {
    const { deps, focusAndFrameSphere } = makeDeps();
    const handler = new CameraFocusHandler(deps);

    const handled = handler.handle(makeIntent({ type: "nodes", ids: [] }));

    expect(handled).toBe(false);
    expect(focusAndFrameSphere).not.toHaveBeenCalled();
  });

  it("frames every target into the free area the chrome leaves (#108)", () => {
    const insets = { top: 0.15, right: 0.26, bottom: 0.2, left: 0 };
    const positions = new Map([
      ["n1", { x: -200, y: 0, z: 0 }],
      ["n2", { x: 200, y: 0, z: 0 }],
    ]);
    const { deps, focusAndFrameSphere } = makeDeps({
      getPosition: (id) => positions.get(id) ?? null,
      getAllNodeIds: () => positions.keys(),
      getFramingInsets: () => insets,
    });
    const handler = new CameraFocusHandler(deps);

    handler.handle(makeIntent({ type: "nodes", ids: ["n1", "n2"] })); // a result, a selection (F)
    handler.handle(makeIntent({ type: "node", id: "n1" })); // double-click a node
    handler.handle(makeIntent({ type: "centroid" })); // double-click the background
    handler.handle(makeIntent({ type: "point", position: { x: 0, y: 0, z: 0 } }));

    expect(focusAndFrameSphere).toHaveBeenCalledTimes(4);
    for (const [, , options] of focusAndFrameSphere.mock.calls) {
      expect(options.insets).toEqual(insets);
    }
  });

  it("no-ops when the camera director isn't mounted yet", () => {
    const { deps, focusAndFrameSphere } = makeDeps({ getDirector: () => null });
    const handler = new CameraFocusHandler(deps);

    const handled = handler.handle(makeIntent({ type: "centroid" }));

    expect(handled).toBe(false);
    expect(focusAndFrameSphere).not.toHaveBeenCalled();
  });

  describe("shared framing clamp: every target frames with visible context", () => {
    afterEach(() => {
      useSimulationStore.setState({ nodeLookup: new Map() });
    });

    const at = (x: number) => ({ x, y: 0, z: 0 });

    it("a one-node result (result and block framing) gets the floor, not a screen-filling close-up", () => {
      const { deps, focusAndFrameSphere, setOrbitTarget } = makeDeps({
        getPosition: (id) => (id === "solo" ? at(7) : null),
      });
      const handler = new CameraFocusHandler(deps);

      handler.handle(makeIntent({ type: "nodes", ids: ["solo"] }));

      const [target, sphere, frameOptions] = focusAndFrameSphere.mock.calls[0];
      expect(sphere.radius).toBe(FRAMING_RADIUS_FLOOR);
      expect(target.x).toBeCloseTo(7);
      // Region relaxation (task 09) is derived from the SAME clamped sphere,
      // so the relaxed minDistance can never stop the fit short.
      expect(setOrbitTarget).toHaveBeenCalledWith(
        expect.objectContaining({ kind: "region", radius: FRAMING_RADIUS_FLOOR })
      );
      expect(frameOptions.minDistanceOverride).toBe(
        minDistanceForRegionRadius(FRAMING_RADIUS_FLOOR)
      );
    });

    it("two nodes sitting close together get the floor too", () => {
      const positions = new Map([
        ["a", at(0)],
        ["b", at(8)],
      ]);
      const { deps, focusAndFrameSphere } = makeDeps({
        getPosition: (id) => positions.get(id) ?? null,
      });

      new CameraFocusHandler(deps).handle(makeIntent({ type: "nodes", ids: ["a", "b"] }));

      const [, sphere] = focusAndFrameSphere.mock.calls[0];
      expect(sphere.radius).toBe(FRAMING_RADIUS_FLOOR);
      expect(sphere.center.x).toBeCloseTo(4);
    });

    it("a large result is framed as-is", () => {
      const positions = new Map([
        ["a", at(-900)],
        ["b", at(900)],
      ]);
      const { deps, focusAndFrameSphere } = makeDeps({
        getPosition: (id) => positions.get(id) ?? null,
        getFramingScale: () => ({ nodeVisualRadius: 20, sceneRadius: 2000 }),
      });

      new CameraFocusHandler(deps).handle(makeIntent({ type: "nodes", ids: ["a", "b"] }));

      const [, sphere] = focusAndFrameSphere.mock.calls[0];
      expect(sphere.radius).toBeCloseTo(900);
    });

    it("asks for the scale of exactly what each target frames", () => {
      const positions = new Map([
        ["n1", at(0)],
        ["n2", at(10)],
      ]);
      const getFramingScale = vi.fn((_ids: readonly string[]) => ({
        nodeVisualRadius: 0,
        sceneRadius: 0,
      }));
      const { deps } = makeDeps({
        getPosition: (id) => positions.get(id) ?? null,
        getAllNodeIds: () => positions.keys(),
        getFramingScale,
      });
      const handler = new CameraFocusHandler(deps);

      handler.handle(makeIntent({ type: "nodes", ids: ["n2"] }));
      handler.handle(makeIntent({ type: "node", id: "n1" }));
      handler.handle(makeIntent({ type: "centroid" }));
      handler.handle(makeIntent({ type: "point", position: at(3) }));

      expect(getFramingScale.mock.calls.map(([ids]) => [...ids])).toEqual([
        ["n2"],
        ["n1"],
        ["n1", "n2"],
        [],
      ]);
    });

    it("every other target (result set, double-click background, bare point) scales its minimum with the scene", () => {
      const sceneRadius = 5000;
      const expected = SCENE_RADIUS_FRAMING_FRACTION * sceneRadius;
      const { deps, focusAndFrameSphere } = makeDeps({
        getPosition: (id) => (id === "lonely" ? at(1) : null),
        getAllNodeIds: () => ["lonely"],
        getFramingScale: () => ({ nodeVisualRadius: 0, sceneRadius }),
      });
      const handler = new CameraFocusHandler(deps);

      handler.handle(makeIntent({ type: "nodes", ids: ["lonely"] }));
      handler.handle(makeIntent({ type: "node", id: "lonely" }));
      handler.handle(makeIntent({ type: "centroid" }));
      handler.handle(makeIntent({ type: "point", position: at(1) }));

      const radii = focusAndFrameSphere.mock.calls.map(([, sphere]) => sphere.radius);
      expect(radii).toHaveLength(4);
      // The double-clicked node is sized to itself, not to the scene.
      expect(radii[1]).toBe(NODE_FOCUS_FALLBACK_RADIUS);
      for (const radius of radii.filter((_, index) => index !== 1)) expect(radius).toBeCloseTo(expected);
    });

    it("defaults to the simulation store's scale: a big hub gets room for its own size", () => {
      const hub = { id: "hub", label: "Hub", x: 0, y: 0, z: 0, edgeCount: 60 } as SimulationNode;
      useSimulationStore.setState({ nodeLookup: new Map([["hub", hub]]) });
      const { deps, focusAndFrameSphere } = makeDeps({
        getPosition: (id) => (id === "hub" ? at(0) : null),
      });

      new CameraFocusHandler(deps).handle(makeIntent({ type: "nodes", ids: ["hub"] }));

      const [, sphere] = focusAndFrameSphere.mock.calls[0];
      expect(sphere.radius).toBeCloseTo(NODE_RADIUS_FRAMING_MULTIPLIER * getNodePickRadius(hub));
      expect(sphere.radius).toBeGreaterThan(FRAMING_RADIUS_FLOOR);
    });
  });
});
