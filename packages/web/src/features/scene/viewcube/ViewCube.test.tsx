// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ViewCube } from "./ViewCube";

import { useSimulationConfigStore } from "@/shared/store/simulationConfigStore";

vi.mock("@react-three/fiber", () => ({
  useThree: (select: (state: unknown) => unknown) => select({ size: { width: 800, height: 600 } }),
  useFrame: () => {},
}));
vi.mock("@react-three/drei", () => ({
  Hud: ({ children }: { children?: ReactNode }) => <div data-testid="hud">{children}</div>,
  OrthographicCamera: () => null,
  Edges: () => null,
}));
vi.mock("@/features/scene/canvas/useSceneTheme", () => ({ useSceneTheme: () => ({}) }));
vi.mock("./viewCubeColors", () => ({
  viewCubeColors: () => ({ faces: {}, hover: "#fff", edge: "#000", backTo3D: "#888" }),
}));

describe("ViewCube", () => {
  afterEach(() => {
    cleanup();
    useSimulationConfigStore.getState().setDimensionality(3);
  });

  it("draws in the 3D camera", () => {
    const { queryByTestId } = render(<ViewCube />);
    expect(queryByTestId("hud")).not.toBeNull();
  });

  it("is hidden in the flat camera, where the camera cannot turn", () => {
    useSimulationConfigStore.getState().setDimensionality(2);
    const { queryByTestId } = render(<ViewCube />);
    expect(queryByTestId("hud")).toBeNull();
  });
});
