import CameraControls from "camera-controls";
import {
  Box3,
  MathUtils,
  Matrix4,
  OrthographicCamera,
  PerspectiveCamera,
  Quaternion,
  Raycaster,
  Sphere,
  Spherical,
  Vector2,
  Vector3,
  Vector4,
} from "three";
import { afterEach, beforeAll, describe, expect, it } from "vitest";

import {
  MIN_FREE_FRACTION,
  MIN_FREE_PX,
  NO_FRAMING_INSETS,
  freeAreaDistanceScale,
  frameExtentIntoFreeArea,
  frameIntoFreeArea,
  framingInsetsFromObstructions,
  hasFramingInsets,
  readFramingInsets,
} from "./freeAreaFraming";

import {
  useSceneObstructionsStore,
  type SceneObstructions,
  type SceneRect,
} from "@/features/shell/obstructions/sceneObstructions";
import type { FramingInsets } from "@/shared/types/camera";

// The web package's camera-controls (3.x). The runtime instance is drei's
// bundled 2.x; both apply `setFocalOffset` identically (x along the camera's
// right, y along its DOWN axis: `_yColumn.multiplyScalar(-focalOffset.y)` in
// `update()`), which is the convention these tests pin through the real code.
// It only needs `DOMRect` for its element rect, which the node test
// environment lacks.
beforeAll(() => {
  const globals = globalThis as unknown as { DOMRect?: unknown };
  globals.DOMRect ??= class {
    x = 0;
    y = 0;
    width = 0;
    height = 0;
    top = 0;
    left = 0;
    right = 0;
    bottom = 0;
  };
  // The subset camera-controls asks for (as drei installs it).
  CameraControls.install({
    THREE: { Box3, MathUtils: { clamp: MathUtils.clamp }, Matrix4, Quaternion, Raycaster, Sphere, Spherical, Vector2, Vector3, Vector4 },
  });
});

const WIDTH = 1440;
const HEIGHT = 900;
const ASPECT = WIDTH / HEIGHT;
const FOV = 35;

const obstructions = (over: Partial<SceneObstructions> = {}): SceneObstructions => ({
  width: WIDTH,
  height: HEIGHT,
  top: 0,
  bottom: HEIGHT,
  rightDock: null,
  ...over,
});

/** The free area's centre, in normalized device coordinates (y up). */
const freeCentreNdc = (insets: FramingInsets) => ({
  x: insets.left - insets.right,
  y: insets.bottom - insets.top,
});

interface FramedView {
  /** The rendered camera, posed the way the app renders it. */
  camera: PerspectiveCamera | OrthographicCamera;
  /** Where the target (the framed sphere's centre) lands on screen, NDC. */
  target: Vector3;
  /** Where the sphere's left, right, top and bottom edges land, NDC. */
  edges: { left: number; right: number; top: number; bottom: number };
}

/**
 * Frames a sphere the way the app does: camera-controls fits it into the
 * WHOLE viewport (`getDistanceToFitSphere`, as `fitToSphere` does), then
 * `frameIntoFreeArea` moves that fit into the free area, applied through the
 * REAL camera-controls (`dollyTo` + `setFocalOffset`). `lens` picks the
 * rendered camera: perspective as is, or orthographic built exactly as
 * `CameraLensTransition` builds it (the perspective camera's pose, a frustum
 * of `distance * tan(fov / 2)`).
 */
const frame = (
  insets: FramingInsets,
  lens: "perspective" | "orthographic",
  radius = 200,
  view: { azimuth: number; polar: number } = { azimuth: 0.4, polar: 1.1 },
): FramedView => {
  const perspective = new PerspectiveCamera(FOV, ASPECT, 0.1, 1e7);
  const controls = new CameraControls(perspective);
  const centre = new Vector3(120, -40, 75);
  controls.setTarget(centre.x, centre.y, centre.z, false);
  controls.rotateTo(view.azimuth, view.polar, false);

  const framed = frameIntoFreeArea({
    fitDistance: controls.getDistanceToFitSphere(radius),
    verticalFovDegrees: FOV,
    aspect: ASPECT,
    insets,
  });
  controls.dollyTo(framed.distance, false);
  controls.setFocalOffset(framed.focalOffset.x, framed.focalOffset.y, 0, false);
  controls.update(0);
  perspective.updateMatrixWorld();

  let camera: PerspectiveCamera | OrthographicCamera = perspective;
  if (lens === "orthographic") {
    const halfHeight = controls.distance * Math.tan(((FOV / 2) * Math.PI) / 180);
    const ortho = new OrthographicCamera(-halfHeight * ASPECT, halfHeight * ASPECT, halfHeight, -halfHeight, 0.1, 1e7);
    ortho.position.copy(perspective.position);
    ortho.quaternion.copy(perspective.quaternion);
    ortho.updateMatrixWorld();
    ortho.updateProjectionMatrix();
    camera = ortho;
  }

  const right = new Vector3().setFromMatrixColumn(camera.matrixWorld, 0).normalize();
  const up = new Vector3().setFromMatrixColumn(camera.matrixWorld, 1).normalize();
  const at = (direction: Vector3, sign: number) =>
    centre.clone().addScaledVector(direction, sign * radius).project(camera);
  return {
    camera,
    target: centre.clone().project(camera),
    edges: {
      left: at(right, -1).x,
      right: at(right, 1).x,
      top: at(up, 1).y,
      bottom: at(up, -1).y,
    },
  };
};

describe("frameIntoFreeArea (#108: framing measures the dock)", () => {
  it("changes nothing when nothing covers the canvas", () => {
    const framed = frameIntoFreeArea({
      fitDistance: 1234,
      verticalFovDegrees: FOV,
      aspect: ASPECT,
      insets: NO_FRAMING_INSETS,
    });
    expect(framed.distance).toBe(1234);
    expect(framed.focalOffset.x).toBe(0);
    expect(framed.focalOffset.y).toBe(0);
    expect(freeAreaDistanceScale(NO_FRAMING_INSETS, ASPECT)).toBe(1);
  });

  const cases: Array<{ name: string; insets: FramingInsets }> = [
    { name: "an open right dock", insets: { ...NO_FRAMING_INSETS, right: 0.27 } },
    { name: "the bottom console", insets: { ...NO_FRAMING_INSETS, bottom: 0.2 } },
    { name: "a left dock", insets: { ...NO_FRAMING_INSETS, left: 0.3 } },
    { name: "all four at once", insets: { top: 0.18, right: 0.27, bottom: 0.2, left: 0.3 } },
  ];

  for (const lens of ["orthographic", "perspective"] as const) {
    describe(`${lens} camera`, () => {
      it("frames the graph dead centre when nothing covers the canvas", () => {
        const { target } = frame(NO_FRAMING_INSETS, lens);
        expect(target.x).toBeCloseTo(0, 6);
        expect(target.y).toBeCloseTo(0, 6);
      });

      for (const { name, insets } of cases) {
        it(`centres the graph in the free area with ${name}, and keeps it inside`, () => {
          const { target, edges } = frame(insets, lens);
          const centre = freeCentreNdc(insets);
          expect(target.x).toBeCloseTo(centre.x, 6);
          expect(target.y).toBeCloseTo(centre.y, 6);

          // The free area in NDC: [-1 + 2*left, 1 - 2*right] across, and
          // [-1 + 2*bottom, 1 - 2*top] up.
          expect(edges.left).toBeGreaterThan(-1 + 2 * insets.left);
          expect(edges.right).toBeLessThan(1 - 2 * insets.right);
          expect(edges.bottom).toBeGreaterThan(-1 + 2 * insets.bottom);
          expect(edges.top).toBeLessThan(1 - 2 * insets.top);
        });
      }
    });
  }

  it("shifts left for a right dock and up for the bottom console, by the free area's own offset", () => {
    const right = frame({ ...NO_FRAMING_INSETS, right: 0.25 }, "orthographic").target;
    expect(right.x).toBeCloseTo(-0.25, 6);
    expect(right.y).toBeCloseTo(0, 6);

    const bottom = frame({ ...NO_FRAMING_INSETS, bottom: 0.2 }, "orthographic").target;
    expect(bottom.x).toBeCloseTo(0, 6);
    expect(bottom.y).toBeCloseTo(0.2, 6);
  });

  it("keeps the graph the same size relative to the free area as a plain fit keeps it to the canvas", () => {
    // Landscape: a plain fit sizes to the canvas height. Chrome that leaves a
    // free area half as tall frames from twice as far, so the graph fills
    // that half the way it filled the whole height.
    const plain = frame(NO_FRAMING_INSETS, "orthographic").edges;
    const halved = frame({ ...NO_FRAMING_INSETS, top: 0.25, bottom: 0.25 }, "orthographic").edges;
    expect(halved.top - halved.bottom).toBeCloseTo((plain.top - plain.bottom) / 2, 6);
    expect(freeAreaDistanceScale({ ...NO_FRAMING_INSETS, top: 0.25, bottom: 0.25 }, ASPECT)).toBeCloseTo(2, 6);
    // A narrower free area only matters once it is narrower than it is tall.
    expect(freeAreaDistanceScale({ ...NO_FRAMING_INSETS, right: 0.3 }, ASPECT)).toBe(1);
    expect(freeAreaDistanceScale({ ...NO_FRAMING_INSETS, left: 0.3, right: 0.35 }, ASPECT)).toBeCloseTo(
      HEIGHT / (WIDTH * 0.35),
      6,
    );
  });

  it("works out the offset for the distance the camera actually ends at", () => {
    const insets = { ...NO_FRAMING_INSETS, right: 0.25 };
    const framed = frameIntoFreeArea({
      fitDistance: 1000,
      verticalFovDegrees: FOV,
      aspect: ASPECT,
      insets,
      clampDistance: () => 600,
    });
    expect(framed.distance).toBe(600);
    const halfWidth = 600 * Math.tan(((FOV / 2) * Math.PI) / 180) * ASPECT;
    expect(framed.focalOffset.x).toBeCloseTo(0.25 * halfWidth, 6);
  });

  it("gives no offset for nonsense camera input, never NaN", () => {
    const framed = frameIntoFreeArea({
      fitDistance: Number.NaN,
      verticalFovDegrees: FOV,
      aspect: ASPECT,
      insets: { ...NO_FRAMING_INSETS, right: 0.25 },
    });
    expect(framed.focalOffset).toEqual({ x: 0, y: 0 });
  });
});

describe("framingInsetsFromObstructions (the measured chrome)", () => {
  afterEach(() => {
    useSceneObstructionsStore.setState({ obstructions: null });
  });

  it("is no inset before anything is measured", () => {
    expect(framingInsetsFromObstructions(null)).toEqual(NO_FRAMING_INSETS);
    expect(hasFramingInsets(framingInsetsFromObstructions(null))).toBe(false);
  });

  it("reads the top chrome, the bottom chrome and an open card in the right dock", () => {
    const insets = framingInsetsFromObstructions(
      obstructions({
        top: 160,
        bottom: 720,
        rightDock: { x: 1056, y: 168, width: 368, height: 544 },
      }),
    );
    expect(insets.top).toBeCloseTo(160 / HEIGHT, 6);
    expect(insets.bottom).toBeCloseTo(180 / HEIGHT, 6);
    expect(insets.right).toBeCloseTo(384 / WIDTH, 6);
    expect(insets.left).toBe(0);
    expect(hasFramingInsets(insets)).toBe(true);
  });

  it("does not count the selection chip or a collapsed card as a dock column", () => {
    // A chip or a card folded to its title bar covers a sliver in the top
    // corner, not the side of the canvas: framing ignores it, as the old
    // collapsed-group rule did.
    const insets = framingInsetsFromObstructions(
      obstructions({
        top: 160,
        bottom: 720,
        rightDock: { x: 1180, y: 168, width: 244, height: 44 },
      }),
    );
    expect(insets.right).toBe(0);
    expect(insets.left).toBe(0);
    expect(insets.top).toBeCloseTo(160 / HEIGHT, 6);
  });

  it("ignores the docks when they leave too narrow a strip (a phone's dock covers the whole row)", () => {
    const insets = framingInsetsFromObstructions(
      obstructions({
        width: 375,
        height: 812,
        top: 120,
        bottom: 640,
        rightDock: { x: 12, y: 128, width: 351, height: 500 },
      }),
    );
    expect(insets.left).toBe(0);
    expect(insets.right).toBe(0);
    expect(insets.top).toBeCloseTo(120 / 812, 6);
  });

  it("ignores the top and bottom chrome when they leave too short a strip", () => {
    // Too short: under the share of the canvas and under the px floor both.
    const tooShort = Math.min(Math.floor(HEIGHT * MIN_FREE_FRACTION), MIN_FREE_PX) - 1;
    const insets = framingInsetsFromObstructions(obstructions({ top: 400, bottom: 400 + tooShort }));
    expect(insets.top).toBe(0);
    expect(insets.bottom).toBe(0);
  });

  it("frames into a strip of the px floor or more, however small a share of the canvas it is (#206)", () => {
    // 260 px of a 900 px canvas: under 0.3 of it, and still room for a graph.
    const insets = framingInsetsFromObstructions(obstructions({ top: 400, bottom: 660 }));
    expect(insets.top).toBeCloseTo(400 / HEIGHT, 6);
    expect(insets.bottom).toBeCloseTo((HEIGHT - 660) / HEIGHT, 6);
  });

  it("reads the live measurements from the shell's store", () => {
    useSceneObstructionsStore.setState({ obstructions: obstructions({ bottom: 720 }) });
    expect(readFramingInsets().bottom).toBeCloseTo(180 / HEIGHT, 6);
  });
});

describe("framingInsetsFromObstructions, card by card (#206)", () => {
  /** The chrome of a 1280 by 800 Scene with one Dataset open grouped, as measured live. */
  const brandCard: SceneRect = { x: 16, y: 16, width: 243, height: 157 };
  const toolbar: SceneRect = { x: 555, y: 16, width: 709, height: 44 };
  const viewCube: SceneRect = { x: 1172, y: 68, width: 92, height: 92 };
  const timelineBand: SceneRect = { x: 16, y: 632, width: 1248, height: 40 };
  const consoleCard: SceneRect = { x: 236, y: 680, width: 765, height: 104 };
  const measured = (over: Partial<SceneObstructions> = {}): SceneObstructions => ({
    width: 1280,
    height: 800,
    // The rows' edges: the top row ends where its tallest card (the brand card) does.
    top: 181,
    bottom: 632,
    rightDock: null,
    cards: [brandCard, toolbar, viewCube, timelineBand, consoleCard],
    ...over,
  });

  it("frames into the box the cards leave, not the band the rows leave", () => {
    const insets = framingInsetsFromObstructions(measured());
    // The brand card takes its corner: the frame starts under the toolbar
    // (60), not under the brand card (181), and beside the card instead.
    expect(insets.top).toBeCloseTo(60 / 800, 6);
    expect(insets.bottom).toBeCloseTo((800 - 632) / 800, 6);
    expect(insets.left).toBeCloseTo(259 / 1280, 6);
    expect(insets.right).toBeCloseTo((1280 - 1172) / 1280, 6);
    // 572 px high, where the rows alone leave 451.
    expect(1 - insets.top - insets.bottom).toBeCloseTo(572 / 800, 6);
  });

  it("stays clear of an open dock column as well", () => {
    const insets = framingInsetsFromObstructions(
      measured({ rightDock: { x: 896, y: 189, width: 368, height: 420 } }),
    );
    expect(insets.right).toBeCloseTo((1280 - 896) / 1280, 6);
    expect(insets.left).toBeCloseTo(259 / 1280, 6);
    expect(insets.top).toBeCloseTo(60 / 800, 6);
  });

  it("still ignores the selection chip or a folded card in a dock", () => {
    const insets = framingInsetsFromObstructions(
      measured({ rightDock: { x: 1020, y: 189, width: 244, height: 44 } }),
    );
    expect(insets.right).toBeCloseTo((1280 - 1172) / 1280, 6);
  });

  it("frames beside a drawer and its pane that opted in, in the strip they leave (#206)", () => {
    // The Datasets drawer and its pane, open over the left of the Scene after a drop.
    const drawer: SceneRect = { x: 16, y: 190, width: 384, height: 425 };
    const pane: SceneRect = { x: 408, y: 190, width: 492, height: 425 };
    const base = measured();
    const insets = framingInsetsFromObstructions({ ...base, cards: [...(base.cards ?? []), drawer, pane] });
    // Right of the pane, from under the view cube to the timeline band: 380 px of 1280, under
    // 0.3 of the canvas. The graph is framed there, not across the whole width behind the drawer.
    expect(insets.left).toBeCloseTo(900 / 1280, 6);
    expect(insets.right).toBe(0);
    expect(insets.top).toBeCloseTo(160 / 800, 6);
    expect(insets.bottom).toBeCloseTo((800 - 632) / 800, 6);
  });

  it("frames by the cards alone when a dock leaves only a sliver (a phone's covers the whole dock row)", () => {
    const phone = {
      width: 375,
      height: 812,
      top: 120,
      bottom: 640,
      cards: [
        { x: 12, y: 12, width: 351, height: 108 },
        { x: 12, y: 640, width: 351, height: 160 },
      ],
    };
    const covered = framingInsetsFromObstructions({ ...phone, rightDock: { x: 12, y: 128, width: 351, height: 500 } });
    const open = framingInsetsFromObstructions({ ...phone, rightDock: null });
    expect(covered).toEqual(open);
    expect(covered.top).toBeCloseTo(120 / 812, 6);
    expect(covered.left).toBe(0);
    expect(covered.right).toBe(0);
  });
});

describe("frameExtentIntoFreeArea (#206: a frame is sized by what the graph shows)", () => {
  const FILL = 0.88;
  /** A lopsided cloud: taller than wide, deep, and reaching farther up than down from its centre. */
  const CLOUD: ReadonlyArray<readonly [number, number, number]> = [
    [-400, -600, 120],
    [350, 700, -300],
    [-150, 200, 500],
    [600, -100, -50],
    [0, 0, 0],
    [-250, 1100, 260],
  ];
  const centre = new Vector3(120, -40, 75);

  /**
   * Frames `cloud` (offsets from `centre`) through the REAL camera-controls,
   * as `fitCameraToGraph` does, and returns where each point lands on screen
   * (NDC, y up) in the lens that draws.
   */
  const frameCloud = (
    insets: FramingInsets,
    lens: "perspective" | "orthographic",
    options: { cloud?: ReadonlyArray<readonly [number, number, number]>; minHalfExtent?: number } = {},
  ) => {
    const cloud = options.cloud ?? CLOUD;
    const perspective = new PerspectiveCamera(FOV, ASPECT, 0.1, 1e7);
    const controls = new CameraControls(perspective);
    controls.setTarget(centre.x, centre.y, centre.z, false);
    controls.rotateTo(0.4, 1.1, false);
    controls.update(0);

    const right = new Vector3(1, 0, 0).applyQuaternion(perspective.quaternion);
    const up = new Vector3(0, 1, 0).applyQuaternion(perspective.quaternion);
    const toward = new Vector3(0, 0, 1).applyQuaternion(perspective.quaternion);
    const offsets = cloud.map(([x, y, z]) => new Vector3(x, y, z));
    const framed = frameExtentIntoFreeArea({
      points: offsets.map((offset) => ({ right: offset.dot(right), up: offset.dot(up), toward: offset.dot(toward) })),
      verticalFovDegrees: FOV,
      aspect: ASPECT,
      insets,
      fill: FILL,
      perspective: lens === "perspective",
      minHalfExtent: options.minHalfExtent,
    });
    controls.dollyTo(framed.distance, false);
    controls.setFocalOffset(framed.focalOffset.x, framed.focalOffset.y, 0, false);
    controls.update(0);
    perspective.updateMatrixWorld();

    let camera: PerspectiveCamera | OrthographicCamera = perspective;
    if (lens === "orthographic") {
      const halfHeight = controls.distance * Math.tan(((FOV / 2) * Math.PI) / 180);
      const ortho = new OrthographicCamera(-halfHeight * ASPECT, halfHeight * ASPECT, halfHeight, -halfHeight, 0.1, 1e7);
      ortho.position.copy(perspective.position);
      ortho.quaternion.copy(perspective.quaternion);
      ortho.updateMatrixWorld();
      ortho.updateProjectionMatrix();
      camera = ortho;
    }
    const shown = offsets.map((offset) => centre.clone().add(offset).project(camera));
    const xs = shown.map((point) => point.x);
    const ys = shown.map((point) => point.y);
    return {
      framed,
      left: Math.min(...xs),
      right: Math.max(...xs),
      bottom: Math.min(...ys),
      top: Math.max(...ys),
    };
  };

  /** The free area shrunk to `FILL`, in NDC: its centre and half sizes. */
  const room = (insets: FramingInsets) => ({
    x: insets.left - insets.right,
    y: insets.bottom - insets.top,
    halfWidth: (1 - insets.left - insets.right) * FILL,
    halfHeight: (1 - insets.top - insets.bottom) * FILL,
  });

  const cases: Array<{ name: string; insets: FramingInsets }> = [
    { name: "nothing covering the canvas", insets: NO_FRAMING_INSETS },
    { name: "the chrome of a Scene", insets: { top: 0.075, right: 0.084, bottom: 0.21, left: 0.2 } },
    { name: "an open right dock", insets: { top: 0.075, right: 0.45, bottom: 0.21, left: 0.2 } },
  ];

  for (const lens of ["orthographic", "perspective"] as const) {
    describe(`${lens} camera`, () => {
      for (const { name, insets } of cases) {
        it(`shows every point inside the free area and fills it on the axis that binds, with ${name}`, () => {
          const shown = frameCloud(insets, lens);
          const free = room(insets);
          const slack = 1e-3;
          expect(shown.left).toBeGreaterThan(free.x - free.halfWidth - slack);
          expect(shown.right).toBeLessThan(free.x + free.halfWidth + slack);
          expect(shown.bottom).toBeGreaterThan(free.y - free.halfHeight - slack);
          expect(shown.top).toBeLessThan(free.y + free.halfHeight + slack);
          // No nearer frame would do: on one axis the points span the room exactly.
          const across = (shown.right - shown.left) / (2 * free.halfWidth);
          const upward = (shown.top - shown.bottom) / (2 * free.halfHeight);
          expect(Math.max(across, upward)).toBeCloseTo(1, 3);
        });
      }
    });
  }

  it("centres what the points show, not the target, so a lopsided layout is not framed for its long side twice", () => {
    const insets = cases[1].insets;
    const shown = frameCloud(insets, "orthographic");
    const free = room(insets);
    expect((shown.left + shown.right) / 2).toBeCloseTo(free.x, 6);
    expect((shown.bottom + shown.top) / 2).toBeCloseTo(free.y, 6);
  });

  it("sizes a layout taller than it is wide by its height, and does not pay for the width it does not use", () => {
    // 600 wide, 1600 tall, flat, seen face on in a canvas 1.6 times as wide as high.
    const flat = { verticalFovDegrees: FOV, aspect: ASPECT, insets: NO_FRAMING_INSETS, fill: 1, perspective: false };
    const tall = frameExtentIntoFreeArea({
      ...flat,
      points: [
        { right: -300, up: -800, toward: 0 },
        { right: 300, up: 800, toward: 0 },
      ],
    });
    const tanUp = Math.tan((FOV * Math.PI) / 360);
    expect(tall.distance).toBeCloseTo(800 / tanUp, 6);
    // (A sphere around the same two points is 854 in radius, and a sphere
    // fit stands where that radius fills the height.)
    // Turned on its side it is sized by its width, which the wide canvas has room for.
    const wide = frameExtentIntoFreeArea({
      ...flat,
      points: [
        { right: -800, up: -300, toward: 0 },
        { right: 800, up: 300, toward: 0 },
      ],
    });
    expect(wide.distance).toBeCloseTo(800 / (tanUp * ASPECT), 6);
  });

  it("keeps a margin in pixels on a small canvas, where a share of it leaves a Group's name no room", () => {
    // A phone: 400 by 800 px, a layout as wide as it is tall, sized by the width.
    const phone = { verticalFovDegrees: FOV, aspect: 0.5, insets: NO_FRAMING_INSETS, fill: 0.9, perspective: false };
    const points = [
      { right: -500, up: -500, toward: 0 },
      { right: 500, up: 500, toward: 0 },
    ];
    const tanAcross = Math.tan((FOV * Math.PI) / 360) * 0.5;
    const byShare = frameExtentIntoFreeArea({ ...phone, points });
    expect(byShare.distance).toBeCloseTo(500 / (0.9 * tanAcross), 6);
    // 40 px a side of 400 leaves the points 80% of the width, not 90%.
    const byPixels = frameExtentIntoFreeArea({ ...phone, points, minMarginPx: 40, canvasPx: { width: 400, height: 800 } });
    expect(byPixels.distance).toBeCloseTo(500 / (0.8 * tanAcross), 6);
    // On a wide canvas the share's margin is the larger, and stays.
    const wide = frameExtentIntoFreeArea({ ...phone, points, minMarginPx: 40, canvasPx: { width: 2000, height: 4000 } });
    expect(wide.distance).toBeCloseTo(byShare.distance, 6);
  });

  it("stands farther back in perspective for a point nearer the camera", () => {
    const base = { verticalFovDegrees: FOV, aspect: ASPECT, insets: NO_FRAMING_INSETS, fill: 1 };
    const points = [
      { right: 0, up: -500, toward: 0 },
      { right: 0, up: 500, toward: 400 },
    ];
    const flat = frameExtentIntoFreeArea({ ...base, points, perspective: false });
    const deep = frameExtentIntoFreeArea({ ...base, points, perspective: true });
    expect(deep.distance).toBeGreaterThan(flat.distance);
  });

  it("counts a lone node's extent as the minimum, so it is framed with room around it", () => {
    const lone = frameCloud(NO_FRAMING_INSETS, "orthographic", { cloud: [[0, 0, 0]], minHalfExtent: 150 });
    const tanUp = Math.tan((FOV * Math.PI) / 360);
    expect(lone.framed.distance).toBeCloseTo(150 / (FILL * tanUp), 6);
    expect(lone.framed.focalOffset).toEqual({ x: 0, y: 0 });
  });

  it("works out the offset for the distance the camera actually ends at", () => {
    const insets = { ...NO_FRAMING_INSETS, right: 0.25 };
    const framed = frameExtentIntoFreeArea({
      points: [
        { right: -900, up: 0, toward: 0 },
        { right: 900, up: 0, toward: 0 },
      ],
      verticalFovDegrees: FOV,
      aspect: ASPECT,
      insets,
      fill: FILL,
      perspective: false,
      clampDistance: () => 600,
    });
    expect(framed.distance).toBe(600);
    const halfWidth = 600 * Math.tan(((FOV / 2) * Math.PI) / 180) * ASPECT;
    expect(framed.focalOffset.x).toBeCloseTo(0.25 * halfWidth, 6);
  });

  it("frames into the whole canvas when the insets leave no area, and gives no offset for nonsense camera input", () => {
    const points = [
      { right: -100, up: -100, toward: 0 },
      { right: 100, up: 100, toward: 0 },
    ];
    const base = { points, verticalFovDegrees: FOV, aspect: ASPECT, fill: FILL, perspective: false };
    const none = frameExtentIntoFreeArea({ ...base, insets: { top: 0.6, right: 0, bottom: 0.6, left: 0 } });
    expect(none).toEqual(frameExtentIntoFreeArea({ ...base, insets: NO_FRAMING_INSETS }));
    const nonsense = frameExtentIntoFreeArea({ ...base, insets: NO_FRAMING_INSETS, aspect: Number.NaN });
    expect(nonsense.focalOffset).toEqual({ x: 0, y: 0 });
  });
});
