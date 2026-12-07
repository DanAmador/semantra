// @vitest-environment jsdom
import { Vector3, type Vector3Like } from "three";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  DRAG_WARM_REQUEST,
  MAX_RELEASE_SPEED,
  NodeDragHandler,
  type NodeDragPhysics,
} from "./NodeDragHandler";

import type { SimulationNode } from "@/entities/brain/model/graphologyBrain.types";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import type { AllIntents } from "@/features/interaction/intents";
import { areNodesPinned } from "@/features/interaction/lib/pinNodes";
import type { subscribePointerLifecycle } from "@/features/interaction/utils";
import { SIM_STEP_MS } from "@/features/scene/graph/simulation/worker/workerTiming";

// The plane-drag math is not under test: a screen point maps straight to the
// world point (x, y, 0), so pointer motion in these tests is world motion.
vi.mock("@/features/interaction/handlers/shared/planeDragLifecycle", () => ({
  startPlaneDragSession: ({ screen }: { screen: { x: number; y: number } }) => ({
    session: {},
    dragAnchorStart: new Vector3(screen.x, screen.y, 0),
  }),
  samplePlaneDragHit: ({ screen, out }: { screen: { x: number; y: number }; out: Vector3 }) =>
    out.set(screen.x, screen.y, 0),
  endPlaneDragSession: ({ clearSession }: { clearSession: () => void }) => clearSession(),
}));

const pointer = { id: 1, source: "mouse" as const };
const modifiers = { shift: false, ctrl: false, alt: false, meta: false };
const target = { type: "node" as const, id: "n1" };

const dragStart = (
  timestamp: number,
  screenPosition = { x: 0, y: 0 },
  originScreenPosition?: { x: number; y: number },
): AllIntents =>
  ({
    type: "dragStart",
    pointer,
    target,
    timestamp,
    modifiers,
    worldAnchor: { x: 0, y: 0, z: 0 },
    screenPosition,
    ...(originScreenPosition ? { originScreenPosition } : {}),
  }) as unknown as AllIntents;

const dragUpdate = (timestamp: number, x: number, y = 0): AllIntents =>
  ({
    type: "dragUpdate",
    pointer,
    target,
    timestamp,
    modifiers,
    screenPosition: { x, y },
  }) as unknown as AllIntents;

const dragEnd = (timestamp: number, modifierOverrides: Partial<typeof modifiers> = {}): AllIntents =>
  ({
    type: "dragEnd",
    pointer,
    target,
    timestamp,
    modifiers: { ...modifiers, ...modifierOverrides },
  }) as unknown as AllIntents;

/** A minimal `{ type: "blur" | "visibilitychange" }` shape is all the handler reads. */
interface FakeLifecycleEvent {
  type: string;
}

const makeHandler = ({
  holdsReleasedNodes = true,
  selected = new Set<string>(),
  prefersReducedMotion = () => false,
}: {
  holdsReleasedNodes?: boolean;
  selected?: Set<string>;
  prefersReducedMotion?: () => boolean;
} = {}) => {
  const nodes = new Map<string, SimulationNode>([
    ["n1", { id: "n1", label: "N1" } as SimulationNode],
    ["n2", { id: "n2", label: "N2" } as SimulationNode],
  ]);
  const simulationActions = {
    beginNodeDrag: vi.fn(),
    updateNodeDragPositions: vi.fn(),
    endNodeDrag: vi.fn(),
    warmSimulation: vi.fn(),
    coolSimulation: vi.fn(),
  };
  const physics: NodeDragPhysics & {
    heatNodes: ReturnType<typeof vi.fn>;
    release: ReturnType<typeof vi.fn>;
  } = {
    heatNodes: vi.fn(),
    release: vi.fn(),
    holdsReleasedNodes: () => holdsReleasedNodes,
  };
  // Fake window-lifecycle bus (blur/visibilitychange), matching the shape of
  // `subscribePointerLifecycle` without touching real window/document
  // listeners: `fireLifecycle` stands in for the browser firing the event.
  let lifecycleSubscriber: ((event: FakeLifecycleEvent) => void) | null = null;
  const subscribeLifecycle = ((subscriber: (event: FakeLifecycleEvent) => void) => {
    lifecycleSubscriber = subscriber;
    return () => {
      if (lifecycleSubscriber === subscriber) lifecycleSubscriber = null;
    };
  }) as unknown as typeof subscribePointerLifecycle;
  const fireLifecycle = (type: "blur" | "visibilitychange") => {
    lifecycleSubscriber?.({ type });
  };
  const handler = new NodeDragHandler(
    () => true,
    () => selected,
    simulationActions,
    {
      camera: {} as never,
      raycaster: {} as never,
      gl: { domElement: {} } as never,
      nodeLookupRef: { current: nodes },
      nodeGpuPoolRef: {
        current: { readPosition: () => ({ x: 0, y: 0, z: 0 }) },
      } as never,
    },
    physics,
    subscribeLifecycle,
    prefersReducedMotion
  );
  return { handler, simulationActions, physics, fireLifecycle };
};

/** Drag n1 along +x at `speed` world units per ms for 120ms, 20ms apart. */
const dragAtSpeed = (handler: NodeDragHandler, speed: number) => {
  handler.handle(dragStart(0));
  for (let t = 20; t <= 120; t += 20) handler.handle(dragUpdate(t, speed * t));
};

const releasedVelocity = (physics: { release: ReturnType<typeof vi.fn> }) => {
  expect(physics.release).toHaveBeenCalledTimes(1);
  const velocities = physics.release.mock.calls[0][0] as ReadonlyMap<string, Vector3Like>;
  return velocities.get("n1");
};

describe("NodeDragHandler drag feel (#67)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.runOnlyPendingTimers();
    vi.useRealTimers();
    // The Alt-pin tests below write a real `pin:*` NamedQuery to this store.
    useNamedQueryStore.getState().clear();
  });

  it("keeps the simulation ticking without heating the Scene: a keep-alive warm (#109)", () => {
    const { handler, simulationActions } = makeHandler();
    handler.handle(dragStart(0));

    const [reason, options] = simulationActions.warmSimulation.mock.calls[0];
    expect(reason).toBe("node-drag:n1");
    // Alpha 0 and target 0: the store's keep-alive, which never touches the
    // global alpha, so a hotter Scene is never cooled and a settled one never
    // reheated (`simulationStore.ts`, `resolveWarmPulse`).
    expect(options).toEqual(DRAG_WARM_REQUEST);
    expect(options).toEqual({ alpha: 0, alphaTarget: 0 });
  });

  it("heats the dragged nodes' neighbourhood locally instead", () => {
    const { handler, physics } = makeHandler({ selected: new Set(["n1", "n2"]) });
    handler.handle(dragStart(0));

    expect(physics.heatNodes).toHaveBeenCalledTimes(1);
    expect([...physics.heatNodes.mock.calls[0][0]].sort()).toEqual(["n1", "n2"]);
  });

  it("on release, carries the smoothed pointer velocity into the node (per simulation tick)", () => {
    const { handler, physics } = makeHandler();
    dragAtSpeed(handler, 0.5);
    handler.handle(dragEnd(130));

    const velocity = releasedVelocity(physics)!;
    expect(velocity.x).toBeCloseTo(0.5 * SIM_STEP_MS, 5);
    expect(velocity.y).toBeCloseTo(0, 5);
    expect(velocity.z).toBeCloseTo(0, 5);
  });

  it("the release velocity is proportional to how fast the pointer was moving", () => {
    const slow = makeHandler();
    dragAtSpeed(slow.handler, 0.25);
    slow.handler.handle(dragEnd(130));
    const fast = makeHandler();
    dragAtSpeed(fast.handler, 0.75);
    fast.handler.handle(dragEnd(130));

    expect(releasedVelocity(fast.physics)!.x).toBeCloseTo(
      3 * releasedVelocity(slow.physics)!.x,
      5
    );
  });

  it("gives every dragged node the same release velocity", () => {
    const { handler, physics } = makeHandler({ selected: new Set(["n1", "n2"]) });
    dragAtSpeed(handler, 0.5);
    handler.handle(dragEnd(130));

    const velocities = physics.release.mock.calls[0][0] as ReadonlyMap<string, Vector3Like>;
    expect(velocities.get("n2")).toEqual(velocities.get("n1"));
  });

  it("does not fling a node the pointer was holding still before letting go", () => {
    const { handler, physics } = makeHandler();
    dragAtSpeed(handler, 0.5);
    handler.handle(dragEnd(400));

    expect(releasedVelocity(physics)).toBeUndefined();
  });

  it("caps a violent flick so the graph never explodes", () => {
    const { handler, physics } = makeHandler();
    dragAtSpeed(handler, 50);
    handler.handle(dragEnd(125));

    const velocity = releasedVelocity(physics)!;
    expect(Math.hypot(velocity.x, velocity.y, velocity.z)).toBeCloseTo(MAX_RELEASE_SPEED, 5);
  });

  it("the node sits under the cursor: anchored where the pointer went down, not a few pixels on", () => {
    const { handler, simulationActions } = makeHandler();
    // The gesture is recognised 30 px after the pointer went down at 0.
    handler.handle(dragStart(0, { x: 30, y: 0 }, { x: 0, y: 0 }));
    handler.handle(dragUpdate(20, 50));

    const positions = simulationActions.updateNodeDragPositions.mock.calls.at(-1)![0] as Map<string, Vector3>;
    // The node started at 0: it has moved the pointer's full 50, not 50 - 30.
    expect(positions.get("n1")!.x).toBe(50);
  });

  it("holds the released node where it was let go (#109)", () => {
    const { handler, simulationActions } = makeHandler();
    dragAtSpeed(handler, 0.5);
    handler.handle(dragEnd(400));

    expect(simulationActions.endNodeDrag).toHaveBeenCalledWith({ hold: true });
  });

  it("lets the node go free where the layout says a dragged node springs back (Real places)", () => {
    const { handler, simulationActions } = makeHandler({ holdsReleasedNodes: false });
    dragAtSpeed(handler, 0.5);
    handler.handle(dragEnd(400));

    expect(simulationActions.endNodeDrag).toHaveBeenCalledWith({ hold: false });
  });

  it("still cools the simulation shortly after release", () => {
    const { handler, simulationActions } = makeHandler();
    dragAtSpeed(handler, 0.5);
    handler.handle(dragEnd(130));
    vi.runOnlyPendingTimers();

    expect(simulationActions.coolSimulation).toHaveBeenCalledWith("node-drag:n1");
  });

  describe("focus loss (blur / visibilitychange)", () => {
    // Not every input type reliably fires `pointercancel` on focus loss, so
    // this is the fallback: an abandoned drag must release the node and end
    // local heat exactly like pointercancel already does, or the heat can
    // latch on a scene forever (packages/physics-verdict.md Part B, Important).

    it("ends the drag on window blur: releases the node and ends local heat", () => {
      const { handler, simulationActions, physics, fireLifecycle } = makeHandler();
      handler.handle(dragStart(0));

      fireLifecycle("blur");

      expect(simulationActions.endNodeDrag).toHaveBeenCalledTimes(1);
      // An empty velocities map is exactly what an ordinary "set down, no
      // fling" release sends, and `releaseDraggedNodes` (dragPhysics.ts)
      // always posts the local-heat cool-off before looking at velocities.
      expect(physics.release).toHaveBeenCalledTimes(1);
      expect(physics.release.mock.calls[0][0].size).toBe(0);
    });

    it("ends the drag on a tab visibilitychange too", () => {
      const { handler, simulationActions, fireLifecycle } = makeHandler();
      handler.handle(dragStart(0));

      fireLifecycle("visibilitychange");

      expect(simulationActions.endNodeDrag).toHaveBeenCalledTimes(1);
    });

    it("stops listening for focus loss once the drag has already ended normally", () => {
      const { handler, simulationActions, fireLifecycle } = makeHandler();
      handler.handle(dragStart(0));
      handler.handle(dragEnd(0));
      simulationActions.endNodeDrag.mockClear();

      fireLifecycle("blur");

      expect(simulationActions.endNodeDrag).not.toHaveBeenCalled();
    });

    it("does nothing on blur when no drag is active", () => {
      const { simulationActions, fireLifecycle } = makeHandler();

      fireLifecycle("blur");

      expect(simulationActions.endNodeDrag).not.toHaveBeenCalled();
    });
  });

  describe("Alt-pin release suppresses the fling", () => {
    it("suppresses the fling when Alt-release pins the node", () => {
      const { handler, physics } = makeHandler();
      dragAtSpeed(handler, 0.5);
      handler.handle(dragEnd(130, { alt: true }));

      expect(releasedVelocity(physics)).toBeUndefined();
    });

    it("actually pins the node released with Alt held", () => {
      const { handler } = makeHandler();
      dragAtSpeed(handler, 0.5);
      handler.handle(dragEnd(130, { alt: true }));

      expect(areNodesPinned(["n1"])).toBe(true);
    });

    it("pins without holding, so an Unpin lets the node rejoin the layout (#109)", () => {
      const { handler, simulationActions } = makeHandler();
      dragAtSpeed(handler, 0.5);
      handler.handle(dragEnd(130, { alt: true }));

      expect(simulationActions.endNodeDrag).toHaveBeenCalledWith({ hold: false });
    });

    it("does not pin the node on an ordinary release", () => {
      const { handler } = makeHandler();
      dragAtSpeed(handler, 0.5);
      handler.handle(dragEnd(130));

      expect(areNodesPinned(["n1"])).toBe(false);
    });
  });

  describe("prefers-reduced-motion suppresses release inertia", () => {
    // Matches CameraFocusHandler's precedent (shared/lib/motion.ts): the
    // glide after release is motion the ticket never asked about, but the
    // codebase already has a rule for it (physics-verdict.md Part B, Minor).

    it("suppresses the fling under prefers-reduced-motion", () => {
      const { handler, physics } = makeHandler({ prefersReducedMotion: () => true });
      dragAtSpeed(handler, 0.5);
      handler.handle(dragEnd(130));

      expect(releasedVelocity(physics)).toBeUndefined();
    });

    it("still flings normally when motion is not reduced", () => {
      const { handler, physics } = makeHandler({ prefersReducedMotion: () => false });
      dragAtSpeed(handler, 0.5);
      handler.handle(dragEnd(130));

      expect(releasedVelocity(physics)).toBeDefined();
    });
  });
});

describe("NodeDragHandler on a touch screen", () => {
  it("leaves a finger's drag over a node to the camera", () => {
    const { handler, simulationActions } = makeHandler();
    const touchDragStart = { ...(dragStart(0) as object), pointer: { id: 7, source: "touch" } } as unknown as AllIntents;

    expect(handler.canHandle(touchDragStart)).toBe(false);
    expect(handler.canHandle(dragStart(0))).toBe(true);
    expect(simulationActions.beginNodeDrag).not.toHaveBeenCalled();
  });
});
