// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import { OrthographicCamera, PerspectiveCamera, Vector3, type Camera } from "three";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";

import { LABEL_BUDGET, LABEL_REFRESH_MS, LABEL_REST_MS } from "./labelBudget";
import { LabelInjector } from "./LabelInjector";
import { LABEL_FONT_SIZE } from "./labelStyle";
import { worldUnitsPerScreenPixel } from "./screenScale";
import { clearTerritoryNameBoxes, publishTerritoryNameBoxes } from "./Territories/territoryNameBoxes";

import { useHoverStore } from "@/entities/brain/store/hoverStore";
import type { GraphProjectionRuntime } from "@/features/scene/graph/runtime/GraphProjectionRuntime";
import { GraphProjectionRuntimeProvider } from "@/features/scene/graph/runtime/GraphProjectionRuntime";
import type { GraphRenderRuntime } from "@/features/scene/graph/runtime/GraphRenderRuntime";
import { GraphRenderRuntimeProvider } from "@/features/scene/graph/runtime/GraphRenderRuntime";
import type { SimulationNode } from "@/features/scene/graph/simulation/state";
import { useLabelStore } from "@/shared/store/labelStore";

// No R3F render loop in jsdom: capture the frame callback and step it by hand.
let frameCallback: (() => void) | null = null;
const camera = new PerspectiveCamera();
/** The camera the overlay hands its portal (`LabelOverlay`), when a test swaps the lens. */
let frameCamera: Camera = camera;
vi.mock("@react-three/fiber", () => ({
  useFrame: (cb: (state: unknown) => void) => {
    frameCallback = () =>
      cb({
        camera: frameCamera,
        size: { width: 800, height: 600 },
        clock: { elapsedTime: 0 },
      });
  },
}));

// What pins a label is `labelRankInputs.test.ts`'s business; here a test says which ids are pinned.
let pinnedForTest = new Set<string>();
vi.mock("./labelRankInputs", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./labelRankInputs")>()),
  pinnedLabelNodeIds: () => pinnedForTest,
}));

// The label body (troika text, gestures) is not under test; only which labels mount, with
// which node object, and how often they render.
const renderedWith = new Map<string, SimulationNode>();
let labelRenders = 0;
vi.mock("./DraggableLabel", () => ({
  DraggableLabel: ({ label, node }: { label: { nodeId: string }; node: SimulationNode }) => {
    renderedWith.set(label.nodeId, node);
    labelRenders += 1;
    return <span data-testid="label">{label.nodeId}</span>;
  },
}));

/**
 * Bug: a cached query switched back on (timeline `[`/`]`, a row toggle, undo) came back
 * WITHOUT labels until T was pressed twice. Re-enabling respawns the nodes into the brain
 * and the label reconciler writes the labels in that same tick, but the projection only
 * commits its coalesced structural sync on the next frame. LabelInjector read the
 * projection's node lookup (a ref) at render time, skipped every label whose node was not
 * there yet, and re-rendered only on label-store changes, so those labels never mounted.
 *
 * The harness mirrors `Graph`'s contract: on a structural commit it refills
 * `nodeLookupRef` and stamps `renderedEdgeTopologyVersionRef` with the projection's
 * `structureVersion`.
 */
const makeRuntimes = () => {
  const nodeLookupRef = { current: new Map<string, SimulationNode>() };
  const renderedEdgeTopologyVersionRef = { current: 0 };
  const projectionRef = { current: { nodes: [], links: [], structureVersion: 0, topologyVersion: 0 } };
  const projection = {
    projectionRef,
    nodeLookupRef,
    renderedEdgeTopologyVersionRef,
  } as unknown as GraphProjectionRuntime;
  // Nodes get a GPU slot (a position) only once a test places them.
  const slots = new Map<string, number>();
  const pool = {
    positionData: new Float32Array(64 * 4),
    positionTexture: { version: 0 },
    getSlot: (id: string) => slots.get(id),
  };
  const renderRuntime = { nodeGpuPoolRef: { current: pool } } as unknown as GraphRenderRuntime;
  const commitProjection = (nodes: SimulationNode[]) => {
    nodeLookupRef.current.clear();
    for (const node of nodes) nodeLookupRef.current.set(String(node.id), node);
    renderedEdgeTopologyVersionRef.current += 1;
  };
  /** Moves a node to a world position, as a simulation tick would. */
  const place = (id: string, [x, y, z]: [number, number, number]) => {
    const slot = slots.get(id) ?? slots.size;
    slots.set(id, slot);
    pool.positionData.set([x, y, z, 1], slot * 4);
    pool.positionTexture.version += 1;
  };
  return { projection, renderRuntime, commitProjection, place };
};

const mount = (runtimes: ReturnType<typeof makeRuntimes>) =>
  render(
    <GraphProjectionRuntimeProvider value={runtimes.projection}>
      <GraphRenderRuntimeProvider value={runtimes.renderRuntime}>
        <LabelInjector />
      </GraphRenderRuntimeProvider>
    </GraphProjectionRuntimeProvider>,
  );

const node = (id: string) => ({ id }) as SimulationNode;

const setLabels = (ids: string[]) =>
  act(() => {
    useLabelStore.getState().applyDiff(
      new Map(ids.map((id) => [id, { text: `Label ${id}` }])),
      new Set(),
    );
  });

/** Steps one frame, at `now` on the clock the budget waits on when given. */
const stepFrame = (now?: number) =>
  act(() => {
    if (now !== undefined) clock.mockReturnValue(now);
    frameCallback?.();
  });

let clock: MockInstance<() => number>;

const mountedLabels = () =>
  screen.queryAllByTestId("label").map((el) => el.textContent ?? "");

let restoreConsole: () => void = () => {};

beforeEach(() => {
  useLabelStore.getState().clear();
  useHoverStore.getState().clearHovered();
  pinnedForTest = new Set();
  clock = vi.spyOn(performance, "now").mockReturnValue(0);
  camera.position.set(0, 0, 0);
  camera.updateMatrixWorld();
  frameCamera = camera;
  frameCallback = null;
  renderedWith.clear();
  labelRenders = 0;
  // React DOM warns about R3F's lowercase `<group>` intrinsic; drop only that noise.
  const original = console.error;
  const spy = vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => {
    if (typeof args[0] === "string" && args[0].includes("is unrecognized in this browser")) return;
    if (typeof args[0] === "string" && args[0].includes("is using incorrect casing")) return;
    original(...args);
  });
  restoreConsole = () => spy.mockRestore();
});

afterEach(() => {
  cleanup();
  restoreConsole();
  clock.mockRestore();
});

describe("LabelInjector mounts labels whose nodes the projection commits later", () => {
  it("a label written before its node reaches the projection mounts once the projection commits", () => {
    const runtimes = makeRuntimes();
    mount(runtimes);

    // Respawn: the reconciler labels the nodes before the projection's next-frame commit.
    setLabels(["a", "b"]);
    expect(mountedLabels()).toEqual([]);

    runtimes.commitProjection([node("a"), node("b")]);
    stepFrame();

    expect(mountedLabels().sort()).toEqual(["a", "b"]);
  });

  it("a label mounted earlier binds to the node object the projection re-created", () => {
    const runtimes = makeRuntimes();
    const original = node("a");
    runtimes.commitProjection([original]);
    mount(runtimes);
    setLabels(["a"]);
    expect(renderedWith.get("a")).toBe(original);

    // The node is dropped and respawned under the same id while its label stays put.
    // DraggableLabel binds its drag gestures to this object, so it must be the live one.
    const respawned = node("a");
    runtimes.commitProjection([respawned]);
    stepFrame();

    expect(renderedWith.get("a")).toBe(respawned);
  });

  it("does not re-render on a projection commit that leaves every label's node unchanged", () => {
    const runtimes = makeRuntimes();
    const a = node("a");
    runtimes.commitProjection([a]);
    mount(runtimes);
    setLabels(["a"]);
    stepFrame();
    const rendersBefore = labelRenders;

    // A structural commit that only adds an unlabeled node.
    runtimes.commitProjection([a, node("z")]);
    stepFrame();
    stepFrame();

    expect(labelRenders).toBe(rendersBefore);
    expect(mountedLabels()).toEqual(["a"]);
  });
});

describe("LabelInjector draws the label budget (#112)", () => {
  const ids = (count: number) => Array.from({ length: count }, (_, i) => `n${String(i).padStart(2, "0")}`);

  // jsdom renders R3F's `<group>` as a plain element: give elements the transform and the
  // `userData` the frame loop writes to a placed label, for these tests only.
  const transformKeys = ["scale", "position"] as const;
  beforeAll(() => {
    for (const key of transformKeys) {
      Object.defineProperty(HTMLElement.prototype, key, {
        configurable: true,
        get(this: Record<string, Vector3 | undefined>) {
          return (this[`__${key}`] ??= new Vector3());
        },
      });
    }
    Object.defineProperty(HTMLElement.prototype, "userData", { configurable: true, get: () => ({}) });
  });
  afterAll(() => {
    for (const key of [...transformKeys, "userData"]) Reflect.deleteProperty(HTMLElement.prototype, key);
  });

  it("draws at most the budget's labels, the highest ranked, and keeps every label in the store", () => {
    const runtimes = makeRuntimes();
    const all = ids(LABEL_BUDGET + 20);
    runtimes.commitProjection(all.map(node));
    mount(runtimes);
    setLabels(all);
    stepFrame();

    // Nothing ranks these apart but their ids.
    expect(mountedLabels().sort()).toEqual(all.slice(0, LABEL_BUDGET));
    expect(useLabelStore.getState().labels.size).toBe(all.length);
  });

  it("draws a pinned label (a hovered node) on top of the budget, as soon as the hover lands", () => {
    const runtimes = makeRuntimes();
    const all = ids(LABEL_BUDGET + 20);
    runtimes.commitProjection(all.map(node));
    mount(runtimes);
    setLabels(all);
    stepFrame();
    const last = all.at(-1)!;
    expect(mountedLabels()).not.toContain(last);

    pinnedForTest = new Set([last]);
    act(() => useHoverStore.getState().setHoveredNode(last));
    stepFrame();

    expect(mountedLabels()).toContain(last);
    expect(mountedLabels()).toHaveLength(LABEL_BUDGET + 1);
  });

  it("picks again once the camera rests, never while it moves", () => {
    const runtimes = makeRuntimes();
    runtimes.commitProjection([node("a"), node("b")]);
    runtimes.place("a", [0, 0, 0]);
    runtimes.place("b", [5000, 0, 0]);
    camera.position.set(0, 0, 1000);
    camera.updateMatrixWorld();
    mount(runtimes);
    setLabels(["a", "b"]);
    stepFrame(0);
    // b is far off to the right.
    expect(mountedLabels()).toEqual(["a"]);

    // Pan over to b.
    camera.position.set(5000, 0, 1000);
    camera.updateMatrixWorld();
    stepFrame(10);
    expect(mountedLabels()).toEqual(["a"]);
    stepFrame(10 + LABEL_REST_MS / 2);
    expect(mountedLabels()).toEqual(["a"]);

    stepFrame(10 + LABEL_REST_MS);
    expect(mountedLabels()).toEqual(["b"]);
  });

  it("follows a moving layout under a still camera on a throttle", () => {
    const runtimes = makeRuntimes();
    runtimes.commitProjection([node("a"), node("b")]);
    runtimes.place("a", [0, 0, 0]);
    runtimes.place("b", [5000, 0, 0]);
    camera.position.set(0, 0, 1000);
    camera.updateMatrixWorld();
    mount(runtimes);
    setLabels(["a", "b"]);
    stepFrame(0);
    expect(mountedLabels()).toEqual(["a"]);

    // The layout pulls b into view.
    runtimes.place("b", [0, -300, 0]);
    stepFrame(100);
    expect(mountedLabels()).toEqual(["a"]);
    stepFrame(LABEL_REFRESH_MS);
    expect(mountedLabels().sort()).toEqual(["a", "b"]);
  });

  it("places labels through the camera it is handed, the orthographic one by default (#179)", () => {
    const runtimes = makeRuntimes();
    runtimes.commitProjection([node("a"), node("b")]);
    runtimes.place("a", [0, 0, 0]);
    runtimes.place("b", [5000, 0, 0]);
    // The orthographic lens looks at b; a is off screen to its left.
    const ortho = new OrthographicCamera(-400, 400, 300, -300, 0.1, 100_000);
    ortho.position.set(5000, 0, 1000);
    ortho.updateMatrixWorld();
    frameCamera = ortho;
    mount(runtimes);
    setLabels(["a", "b"]);
    stepFrame(0);

    expect(mountedLabels()).toEqual(["b"]);
  });

  it.each([
    ["perspective", () => new PerspectiveCamera(50, 800 / 600, 0.1, 100_000)],
    ["orthographic", () => new OrthographicCamera(-400, 400, 300, -300, 0.1, 100_000)],
  ] as const)("draws every label the same size on screen, near or far, through the %s lens (#179)", (_lens, lens) => {
    const runtimes = makeRuntimes();
    runtimes.commitProjection([node("near"), node("far")]);
    runtimes.place("near", [-150, 0, 600]);
    runtimes.place("far", [150, 0, -3000]);
    const view = lens();
    view.position.set(0, 0, 1000);
    view.updateMatrixWorld();
    frameCamera = view;
    mount(runtimes);
    setLabels(["near", "far"]);
    stepFrame(0);
    expect(mountedLabels().sort()).toEqual(["far", "near"]);

    // The glyph's height on screen: its world size over what one pixel spans at its node.
    const screenHeight = (id: string, [x, y, z]: [number, number, number]) => {
      const group = screen.getByText(id).parentElement as unknown as { scale: Vector3 };
      const unitsPerPixel = worldUnitsPerScreenPixel(view, view.position.distanceTo(new Vector3(x, y, z)), 600);
      return (group.scale.x * LABEL_FONT_SIZE) / unitsPerPixel;
    };
    const near = screenHeight("near", [-150, 0, 600]);
    const far = screenHeight("far", [150, 0, -3000]);
    expect(near).toBeGreaterThan(10);
    expect(far).toBeCloseTo(near, 6);
  });
});

describe("LabelInjector keeps a pinned label whole (ticket quiet-scene/141)", () => {
  const transformKeys = ["scale", "position"] as const;
  beforeAll(() => {
    for (const key of transformKeys) {
      Object.defineProperty(HTMLElement.prototype, key, {
        configurable: true,
        get(this: Record<string, Vector3 | undefined>) {
          return (this[`__${key}`] ??= new Vector3());
        },
      });
    }
    Object.defineProperty(HTMLElement.prototype, "userData", { configurable: true, get: () => ({}) });
  });
  afterAll(() => {
    for (const key of [...transformKeys, "userData"]) Reflect.deleteProperty(HTMLElement.prototype, key);
  });
  afterEach(() => clearTerritoryNameBoxes());

  /** Draws one label for a node at `at`, pinned or not, and returns where its group sits. */
  const placedAt = (at: [number, number, number], pinned: boolean): Vector3 => {
    cleanup();
    pinnedForTest = new Set(pinned ? ["a"] : []);
    useLabelStore.getState().clear();
    const runtimes = makeRuntimes();
    runtimes.commitProjection([node("a")]);
    runtimes.place("a", at);
    const view = new PerspectiveCamera();
    view.position.set(0, 0, 1000);
    view.updateMatrixWorld();
    frameCamera = view;
    mount(runtimes);
    setLabels(["a"]);
    stepFrame(0);
    return (screen.getByText("a").parentElement as unknown as { position: Vector3 }).position;
  };

  it("slides a pinned label in from the Scene's edge, and leaves an unpinned one alone", () => {
    const pinned = placedAt([460, 0, 0], true);
    const pinnedX = pinned.x;
    const plain = placedAt([460, 0, 0], false);
    expect(plain.x).toBeCloseTo(460, 6);
    expect(pinnedX).toBeLessThan(460 - 30);
  });

  it("leaves a pinned label in the middle of the Scene where it is", () => {
    expect(placedAt([0, 0, 0], true).x).toBeCloseTo(0, 6);
  });

  it("slides a pinned label off a Group name it sits on", () => {
    const base = placedAt([0, 0, 0], false).y;
    // The label's centre sits some 22 px above the canvas's centre (300).
    publishTerritoryNameBoxes([{ x0: 300, x1: 500, y0: 270, y1: 290 }]);
    expect(placedAt([0, 0, 0], true).y).toBeGreaterThan(base + 10);
  });
});
