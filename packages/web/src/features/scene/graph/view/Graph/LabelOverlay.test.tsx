// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { OrthographicCamera, PerspectiveCamera, type Camera } from "three";
import { afterEach, describe, expect, it, vi } from "vitest";

// No R3F renderer in jsdom: the root's state is a plain object, and the portal is recorded.
let rootCamera: Camera = new PerspectiveCamera();
const portalStates: unknown[] = [];
vi.mock("@react-three/fiber", () => ({
  useThree: (select: (state: { gl: object; camera: Camera }) => unknown) => select({ gl: {}, camera: rootCamera }),
  useFrame: () => {},
  createPortal: (_children: unknown, _scene: unknown, state?: unknown) => {
    portalStates.push(state);
    return null;
  },
}));
vi.mock("./LabelInjector", () => ({ LabelInjector: () => null }));
vi.mock("./EdgeLabelInjector", () => ({ EdgeLabelInjector: () => null }));
vi.mock("./NodeStatusOverlay", () => ({ NodeStatusOverlay: () => null }));

import { LabelOverlay } from "./LabelOverlay";

const portalCamera = () => (portalStates.at(-1) as { camera?: Camera } | undefined)?.camera;

/**
 * Bug (#179): an R3F portal keeps the camera it was created with, so once the lens swapped to
 * the orthographic camera, labels were sized with the stale perspective one and drawn with the
 * orthographic one, and grew or shrank wildly as the camera zoomed in.
 */
describe("LabelOverlay", () => {
  afterEach(() => {
    cleanup();
    portalStates.length = 0;
  });

  it("hands its portal the camera it draws with, and the new one when the lens swaps", () => {
    const perspective = new PerspectiveCamera();
    rootCamera = perspective;
    const { rerender } = render(<LabelOverlay />);
    expect(portalCamera()).toBe(perspective);

    const orthographic = new OrthographicCamera();
    rootCamera = orthographic;
    rerender(<LabelOverlay />);
    expect(portalCamera()).toBe(orthographic);
  });
});
