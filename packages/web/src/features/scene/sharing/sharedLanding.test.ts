import { describe, expect, it, vi } from "vitest";

const { claimMock, fitMock } = vi.hoisted(() => ({ claimMock: vi.fn(), fitMock: vi.fn() }));
vi.mock("@/features/scene/camera/resultFraming", () => ({ claimFrameRequest: claimMock }));
vi.mock("@/features/scene/camera/fitCameraToGraph", () => ({ fitCameraToGraph: fitMock }));

import { frameWholeGraphForSharedLanding } from "./sharedLanding";

import { useSimulationStore } from "@/features/scene/graph/simulation/state";

// The restore re-runs the sharer's queries and each framed its own nodes, so the last to settle
// (a selection, a Group) won: a visitor landed zoomed on part of the graph (2026-10-07 audit).
describe("frameWholeGraphForSharedLanding", () => {
  it("claims the camera for every node in the Scene and ends on Fit's frame of the whole graph", () => {
    claimMock.mockReset();
    fitMock.mockReset();
    useSimulationStore.setState({ nodeLookup: new Map([["a", {}], ["b", {}]]) as never });

    frameWholeGraphForSharedLanding();

    expect(claimMock).toHaveBeenCalledTimes(1);
    const [ids, frame] = claimMock.mock.calls[0] as [string[], () => void];
    expect([...ids].sort()).toEqual(["a", "b"]);
    frame();
    expect(fitMock).toHaveBeenCalledWith(null, { force: true });
  });

  it("waits for the restored nodes to reach the simulation before it claims", () => {
    claimMock.mockReset();
    useSimulationStore.setState({ nodeLookup: new Map() as never });

    frameWholeGraphForSharedLanding();
    expect(claimMock).not.toHaveBeenCalled();

    useSimulationStore.setState({ nodeLookup: new Map([["a", {}]]) as never });
    expect(claimMock).toHaveBeenCalledTimes(1);
    expect(claimMock.mock.calls[0][0]).toEqual(["a"]);
  });
});
