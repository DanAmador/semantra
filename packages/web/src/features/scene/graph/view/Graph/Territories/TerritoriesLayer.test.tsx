// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TerritoriesLayer, TerritoriesLayerView } from "./TerritoriesLayer";

import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import type { GroupingResult } from "@/features/scene/derivation/groupings/activeGroupings";

// Any R3F hook reached means the renderer mounted; with nothing outlined it must never get that far.
vi.mock("@react-three/fiber", () => ({
  useThree: () => {
    throw new Error("the territory renderer mounted while nothing is outlined");
  },
  useFrame: () => {
    throw new Error("the territory renderer registered a frame callback while nothing is outlined");
  },
}));

const outline = (groups: GroupingResult["groups"]): GroupingResult => ({
  queryId: "grouping:x",
  handle: "groupcommunity",
  spec: { keys: [{ kind: "field", field: "community" }] },
  groups,
  membership: new Map(groups.map((group) => [`${group.id}-node`, [group.id]])),
  character: "category",
});

const alpha: GroupingResult["groups"][number] = {
  id: "field:community=1",
  label: "Alpha",
  level: 0,
  parentId: null,
  memberCount: 3,
  keyIndex: 0,
  character: "category",
  other: false,
};

describe("TerritoriesLayer: territories draw the Outline Grouping (#124)", () => {
  beforeEach(() => useNamedQueryStore.getState().clear());
  afterEach(() => {
    cleanup();
    useNamedQueryStore.getState().clear();
  });

  it("costs nothing while no Grouping outlines: no renderer, no frame callback", () => {
    const { container } = render(<TerritoriesLayer />);
    expect(container.innerHTML).toBe("");
  });

  it("draws nothing for an Outline Grouping that found no Groups", () => {
    const { container } = render(<TerritoriesLayerView outline={outline([])} reach={1.5} />);
    expect(container.innerHTML).toBe("");
  });

  it("mounts the renderer while a Grouping with Groups outlines", () => {
    // Outside a canvas the renderer's first R3F hook throws: proof it mounted.
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(() => render(<TerritoriesLayerView outline={outline([alpha])} reach={1.5} />)).toThrow(/renderer mounted/);
    error.mockRestore();
  });

  it("never recolours or places names on the render frame: the frame only snapshots, applies and moves", () => {
    // vitest runs from packages/web.
    const source = readFileSync(
      resolve(process.cwd(), "src/features/scene/graph/view/Graph/Territories/TerritoriesLayer.tsx"),
      "utf8",
    );
    expect(source).not.toMatch(/buildSpatialAdjacency|spatialAdjacencySteps|assignTerritoryHues/);
    expect(source).toMatch(/recolorer\.request\(\s*snapshotForRecolor\(/);
    // Names: placed on camera rest (and topology change) only, never once per moving frame.
    expect(source).toMatch(/if \(cameraAtRest && namesDirtyRef\.current\)/);
  });
});
