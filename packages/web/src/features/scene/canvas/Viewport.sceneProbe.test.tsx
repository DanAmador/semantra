// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { StrictMode, useLayoutEffect, useRef, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { Viewport } from "./Viewport";

import { resetSceneProbe, sceneProbe } from "@/features/scene/dock/sceneProbe";

vi.mock("@/features/scene/canvas/webglSupport", () => ({ detectWebGL2: () => true }));

// R3F's <Canvas> needs a real WebGL context, which jsdom lacks. This stand-in keeps the part the
// probe depends on: one drawing element per Canvas, and `onCreated` called once with it, after mount.
vi.mock("@react-three/fiber", () => ({
  Canvas: ({ onCreated }: { onCreated?: (state: { gl: { domElement: HTMLCanvasElement } }) => void }) => {
    const [element] = useState(() => document.createElement("canvas"));
    const created = useRef(false);
    useLayoutEffect(() => {
      if (created.current) return;
      created.current = true;
      onCreated?.({ gl: { domElement: element } });
    });
    return <div data-testid="mock-canvas" />;
  },
}));

vi.mock("@/features/interaction/ui/CanvasContextMenu/CanvasContextMenu", () => ({
  CanvasContextMenu: () => null,
}));

describe("Viewport and the Scene probe", () => {
  beforeEach(() => resetSceneProbe());
  afterEach(cleanup);

  it("reads one genuine mount as one under StrictMode, and keeps watching the WebGL context", () => {
    render(
      <StrictMode>
        <Viewport />
      </StrictMode>,
    );
    expect(sceneProbe()).toMatchObject({ mounts: 1, unmounts: 0 });
    const element = sceneProbe().glElement;
    expect(element).toBeInstanceOf(HTMLCanvasElement);
    element?.dispatchEvent(new Event("webglcontextlost"));
    expect(sceneProbe().contextLosses).toBe(1);
  });

  it("still counts a real remount, and stops watching an unmounted Scene", () => {
    const first = render(<Viewport />);
    const firstElement = sceneProbe().glElement;
    first.unmount();
    render(<Viewport />);
    expect(sceneProbe()).toMatchObject({ mounts: 2, unmounts: 1 });
    expect(sceneProbe().glElement).not.toBe(firstElement);
    firstElement?.dispatchEvent(new Event("webglcontextlost"));
    expect(sceneProbe().contextLosses).toBe(0);
  });
});
