import { describe, expect, it } from "vitest";

import { shouldRebuildEdges } from "@/features/scene/graph/view/Graph/Coordinator/edgeRebuild";

describe("shouldRebuildEdges", () => {
  it("rebuilds when only rendered-edge topology changes", () => {
    expect(
      shouldRebuildEdges({
        nodePositionVersion: 4,
        previousNodePositionVersion: 4,
        renderedEdgeTopologyVersion: 2,
        previousRenderedEdgeTopologyVersion: 1,
      })
    ).toBe(true);
  });

  it("does not rebuild when neither node positions nor edge topology changed", () => {
    expect(
      shouldRebuildEdges({
        nodePositionVersion: 4,
        previousNodePositionVersion: 4,
        renderedEdgeTopologyVersion: 2,
        previousRenderedEdgeTopologyVersion: 2,
      })
    ).toBe(false);
  });

  // A fade running out is not one of them: its ghost links are let go on their own
  // (`RemovalFades.expiredVersion`, `releaseFadedLinks`).
  it("rebuilds when links start fading as removal ghosts, or a ghost ends early (#75)", () => {
    expect(
      shouldRebuildEdges({
        nodePositionVersion: 4,
        previousNodePositionVersion: 4,
        renderedEdgeTopologyVersion: 2,
        previousRenderedEdgeTopologyVersion: 2,
        removalFadeVersion: 3,
        previousRemovalFadeVersion: 2,
      })
    ).toBe(true);
  });
});
