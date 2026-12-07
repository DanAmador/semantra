import { describe, expect, it } from "vitest";

import {
  nodeStatusMarkerKey,
  selectNodeStatusMarkers,
  statusMarkerColors,
} from "./nodeStatusMarkers";

import { byId } from "@/entities/query/model/derivedQuery";
import type { NamedQuery } from "@/entities/query/model/namedQuery";
import { cleanupQueryIdForAnchor } from "@/features/interaction/lib/cleanupGraph";
import {
  SCENE_BACKGROUND_COLOR,
  SCENE_DARK_BACKGROUND_COLOR,
  SCENE_DARK_INK_COLOR,
  SCENE_INK_COLOR,
  SCENE_THEMES,
} from "@/features/scene/canvas/sceneTheme";

const pinQuery = (id: string, ids: string[]): NamedQuery => ({
  id,
  handle: id,
  action: "pin",
  target: "nodes",
  producer: { kind: "pipeline", source: byId(ids), effectors: [] },
});

const cleanupQuery = (anchorId: string, nodeIds: string[]): NamedQuery => ({
  id: cleanupQueryIdForAnchor(anchorId),
  handle: `cleanup${anchorId}`,
  action: "hide",
  target: "both",
  origin: "system",
  transient: true,
  producer: { kind: "pipeline", source: { kind: "or", sources: [byId(nodeIds)] }, effectors: [] },
});

describe("selectNodeStatusMarkers", () => {
  it("witnesses collapsed and pinned statuses with their source queries", () => {
    const pinned = pinQuery("pin:one", ["human"]);
    const cleanup = cleanupQuery("human", ["a", "b"]);

    expect(selectNodeStatusMarkers([pinned, cleanup])).toEqual([
      expect.objectContaining({
        nodeId: "human",
        sourceQueryId: cleanup.id,
        action: "hide",
        text: "+2",
      }),
      expect.objectContaining({
        nodeId: "human",
        sourceQueryId: pinned.id,
        action: "pin",
        text: "▼",
      }),
    ]);
  });

  it("uses a collision-free compound key instead of delimiter concatenation", () => {
    const first = {
      nodeId: "c",
      sourceQueryId: "a:b",
      action: "pin" as const,
      text: "▼",
      verticalOffset: 0,
      horizontalOffset: 0,
    };
    const second = { ...first, nodeId: "b:c", sourceQueryId: "a" };

    expect(nodeStatusMarkerKey(first)).not.toBe(nodeStatusMarkerKey(second));
  });

  it("returns the cached projection for the same query snapshot", () => {
    const queries = [pinQuery("pin:one", ["human"])];
    expect(selectNodeStatusMarkers(queries)).toBe(selectNodeStatusMarkers(queries));
  });
});

describe("statusMarkerColors", () => {
  it("draws a marker in the theme's ink with a halo of its own canvas, on paper and on the dark canvas", () => {
    expect(statusMarkerColors(SCENE_THEMES.light)).toEqual({
      color: SCENE_INK_COLOR,
      outlineColor: SCENE_BACKGROUND_COLOR,
    });
    expect(statusMarkerColors(SCENE_THEMES.dark)).toEqual({
      color: SCENE_DARK_INK_COLOR,
      outlineColor: SCENE_DARK_BACKGROUND_COLOR,
    });
  });

  it("is a solid mark in neither theme's signal colour, the colour of a selection ring", () => {
    for (const theme of Object.values(SCENE_THEMES)) {
      const { color, outlineColor } = statusMarkerColors(theme);
      expect(color).not.toBe(outlineColor);
      expect(color).not.toBe(theme.signal);
      expect(outlineColor).not.toBe(theme.signal);
    }
  });
});
