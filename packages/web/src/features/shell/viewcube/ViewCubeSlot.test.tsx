// @vitest-environment jsdom
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { ViewCubeSlot, VIEW_CUBE_BOX_PX } from "./ViewCubeSlot";
import { useViewCubeSlotStore } from "./viewCubeSlotStore";

import { useSimulationConfigStore } from "@/shared/store/simulationConfigStore";

describe("ViewCubeSlot", () => {
  afterEach(() => {
    cleanup();
    useSimulationConfigStore.getState().setDimensionality(3);
  });

  it("reserves the cube's box in the 3D camera", () => {
    const { container } = render(<ViewCubeSlot />);
    const slot = container.firstElementChild as HTMLElement;
    expect(slot.style.width).toBe(`${VIEW_CUBE_BOX_PX}px`);
    expect(slot.style.height).toBe(`${VIEW_CUBE_BOX_PX}px`);
  });

  it("reserves nothing in the flat camera, where the cube is hidden", () => {
    useSimulationConfigStore.getState().setDimensionality(2);
    const { container } = render(<ViewCubeSlot />);
    expect(container.firstElementChild).toBeNull();
    expect(useViewCubeSlotStore.getState().anchor).toBeNull();
  });

  it("gives the box back when the camera goes flat", () => {
    const { container } = render(<ViewCubeSlot />);
    expect(container.firstElementChild).not.toBeNull();
    act(() => useSimulationConfigStore.getState().setDimensionality(2));
    expect(container.firstElementChild).toBeNull();
  });
});
