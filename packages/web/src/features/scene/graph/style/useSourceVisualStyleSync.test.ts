import { describe, expect, it } from "vitest";

import { collectVisibleSourceTypes } from "./useSourceVisualStyleSync";

import type { DataSource } from "@/entities/source/sceneDataSourceStore";

const makeSource = (overrides: Partial<DataSource> = {}): DataSource => ({
  sourceId: "source-1",
  sourceName: "Source 1",
  connectorId: "wikidata",
  status: "loaded",
  spawnedKinds: new Set(),
  ...overrides,
}) as DataSource;

describe("collectVisibleSourceTypes", () => {
  it("returns an empty set when there are no attached sources", () => {
    expect(collectVisibleSourceTypes(new Map())).toEqual(new Set());
  });

  it("skips sources with absent graphData", () => {
    const attachedSources = new Map<string, DataSource>([
      ["a", makeSource({ sourceId: "a", graphData: undefined })],
    ]);

    expect(collectVisibleSourceTypes(attachedSources)).toEqual(new Set());
  });

  it("dedupes repeated types within and across sources", () => {
    const attachedSources = new Map<string, DataSource>([
      [
        "a",
        makeSource({
          sourceId: "a",
          graphData: {
            nodes: [
              { id: "1", label: "Alice", type: "Person" },
              { id: "2", label: "Bob", type: "Person" },
            ],
            links: [],
          },
        }),
      ],
      [
        "b",
        makeSource({
          sourceId: "b",
          graphData: {
            nodes: [{ id: "3", label: "Acme", type: "Organization" }],
            links: [],
          },
        }),
      ],
    ]);

    expect(collectVisibleSourceTypes(attachedSources)).toEqual(
      new Set(["Person", "Organization"]),
    );
  });

  it("ignores nodes with no type", () => {
    const attachedSources = new Map<string, DataSource>([
      [
        "a",
        makeSource({
          graphData: {
            nodes: [
              { id: "1", label: "Untyped", type: null },
              { id: "2", label: "Typed", type: "Event" },
            ],
            links: [],
          },
        }),
      ],
    ]);

    expect(collectVisibleSourceTypes(attachedSources)).toEqual(new Set(["Event"]));
  });
});
