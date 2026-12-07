import { describe, expect, it } from "vitest";

import {
  isHoveredNodeRenderable,
  shouldClearHoveredNode,
} from "@/features/interaction/hooks/useHoveredNodeIntegrity";

describe("useHoveredNodeIntegrity helpers", () => {
  it("treats inactive or collapsed hovered nodes as invalid", () => {
    expect(
      isHoveredNodeRenderable("node-1", () => ({
        active: false,
      }))
    ).toBe(false);
    expect(
      isHoveredNodeRenderable("node-1", () => ({
        active: true,
        isCollapsed: true,
      }))
    ).toBe(false);
  });

  it("clears hovered nodes when a node structural change leaves them non-renderable", () => {
    expect(
      shouldClearHoveredNode(
        {
          type: "activeChanged",
          entityType: "node",
          key: "node-1",
        },
        new Set(["node-1"]),
        () => false
      )
    ).toBe(true);
  });

  it("keeps hover when all currently hovered nodes are still renderable", () => {
    expect(
      shouldClearHoveredNode(
        {
          type: "collapsedChanged",
          entityType: "node",
          key: "node-1",
        },
        new Set(["node-1", "node-2"]),
        () => true
      )
    ).toBe(false);
  });
});
