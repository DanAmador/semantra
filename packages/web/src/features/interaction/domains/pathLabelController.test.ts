import { describe, expect, it, vi } from "vitest";

import { createPathLabelController } from "./pathLabelController";

/**
 * The controller used to borrow `system:hover`'s highlight via `setHoveredNode`
 * because no path witness existed. Commit `41f51d83` shipped `system:path-active` /
 * `system:path-active-dim` in systemQueries.ts, so highlighting the path no longer
 * needs a second, worse-behaved channel through the hover store.
 */
describe("createPathLabelController (fake-hover borrow removed)", () => {
  const makeDeps = () => ({
    getPathNodeIds: vi.fn(() => new Set(["node-a", "node-b"])),
    setLegibilityEnabled: vi.fn(),
    isSimulationActive: vi.fn(() => true),
    setForceOverlayEnabled: vi.fn(),
    warmSimulation: vi.fn(),
    coolSimulation: vi.fn(),
    setHoveredNode: vi.fn(),
  });

  it("activatePathLabels never writes to the hover store", () => {
    const deps = makeDeps();
    const controller = createPathLabelController(deps);

    controller.activatePathLabels();

    expect(deps.setLegibilityEnabled).toHaveBeenCalledWith(true);
    expect(deps.setForceOverlayEnabled).toHaveBeenCalledWith("path-label-legibility", true);
    expect(deps.warmSimulation).toHaveBeenCalled();
    expect(deps.setHoveredNode).not.toHaveBeenCalled();
  });

  it("deactivatePathLabels never writes to the hover store", () => {
    const deps = makeDeps();
    const controller = createPathLabelController(deps);

    controller.deactivatePathLabels();

    expect(deps.setLegibilityEnabled).toHaveBeenCalledWith(false);
    expect(deps.setForceOverlayEnabled).toHaveBeenCalledWith("path-label-legibility", false);
    expect(deps.coolSimulation).toHaveBeenCalled();
    expect(deps.setHoveredNode).not.toHaveBeenCalled();
  });
});
