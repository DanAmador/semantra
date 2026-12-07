// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const detectWebGL2Mock = vi.fn(() => true);

vi.mock("@/features/scene/canvas/webglSupport", () => ({
  detectWebGL2: () => detectWebGL2Mock(),
}));

// R3F's <Canvas> needs a real WebGL context to mount in jsdom, so stub it to keep
// this test focused on Viewport's gating logic rather than canvas plumbing.
vi.mock("@react-three/fiber", () => ({
  Canvas: ({ children }: { children?: React.ReactNode }) => (
    <div data-testid="mock-canvas">{children}</div>
  ),
}));

vi.mock("@/features/interaction/ui/CanvasContextMenu/CanvasContextMenu", () => ({
  CanvasContextMenu: () => null,
}));

import { Viewport } from "./Viewport";

describe("Viewport", () => {
  afterEach(() => {
    cleanup();
    detectWebGL2Mock.mockReset();
  });

  it("renders the WebGL2 fallback card when detection fails", () => {
    detectWebGL2Mock.mockReturnValue(false);

    render(<Viewport />);

    expect(screen.getByText(/WebGL2 required/i)).toBeTruthy();
    expect(
      screen.getByText(/This demo needs WebGL2 for the 3D graph/i),
    ).toBeTruthy();
    expect(
      screen.getByText("https://github.com/DanAmador/semantic-graph"),
    ).toBeTruthy();
    expect(screen.queryByTestId("mock-canvas")).toBeNull();
  });

  it("renders the Canvas when WebGL2 is supported", () => {
    detectWebGL2Mock.mockReturnValue(true);

    render(<Viewport />);

    expect(screen.getByTestId("mock-canvas")).toBeTruthy();
    expect(screen.queryByText(/WebGL2 required/i)).toBeNull();
  });
});
