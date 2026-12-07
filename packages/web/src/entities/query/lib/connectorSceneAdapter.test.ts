import { beforeEach, describe, expect, it } from "vitest";

import { partitionPayloadIds, resolveActiveOrFirstSourceForConnector } from "./connectorSceneAdapter";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import type { RawGraphPayload } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store";
import type { ConnectorId } from "@/entities/query/model/connector";

describe("partitionPayloadIds", () => {
  beforeEach(() => {
    useGraphStore.setState({ brain: createGraphologyBrain(), sourceIndex: new Map() });
  });

  it("splits a payload's node ids into ones already in the scene vs. new ones", () => {
    const brain = useGraphStore.getState().brain;
    brain.mutate.addNode("existing-1", { id: "existing-1", label: "Existing" });

    const payload: RawGraphPayload = {
      nodes: [
        { id: "existing-1", label: "Existing", type: null },
        { id: "new-1", label: "New", type: null },
      ],
      links: [],
    };

    const { inSceneIds, materializableIds } = partitionPayloadIds(payload);

    expect(inSceneIds).toEqual(new Set(["existing-1"]));
    expect(materializableIds).toEqual(new Set(["new-1"]));
  });

  it("ignores nodes with a null/undefined id", () => {
    const payload: RawGraphPayload = {
      nodes: [
        { id: null, label: null, type: null },
        { id: "new-1", label: "New", type: null },
      ],
      links: [],
    };

    const { inSceneIds, materializableIds } = partitionPayloadIds(payload);

    expect(inSceneIds.size).toBe(0);
    expect(materializableIds).toEqual(new Set(["new-1"]));
  });
});

describe("resolveActiveOrFirstSourceForConnector", () => {
  const mockSources = new Map([
    [
      "source-1",
      {
        sourceId: "source-1",
        sourceName: "Source 1",
        connectorId: "wikidata" as ConnectorId,
      },
    ],
    [
      "source-2",
      {
        sourceId: "source-2",
        sourceName: "Source 2",
        connectorId: "imported" as ConnectorId,
      },
    ],
    [
      "source-3",
      {
        sourceId: "source-3",
        sourceName: "Source 3",
        connectorId: "wikidata" as ConnectorId,
      },
    ],
  ]);

  it("returns the active source if it matches the connectorId", () => {
    const result = resolveActiveOrFirstSourceForConnector(
      "source-1",
      "wikidata",
      mockSources
    );
    expect(result).toEqual(mockSources.get("source-1"));
  });

  it("returns the first attached source of that connector when no active match", () => {
    const result = resolveActiveOrFirstSourceForConnector(
      "source-2",
      "wikidata",
      mockSources
    );
    // Should return one of the wikidata sources (source-1 or source-3)
    expect(result).toBeDefined();
    expect(result?.connectorId).toBe("wikidata");
    expect(["source-1", "source-3"]).toContain(result?.sourceId);
  });

  it("returns undefined when no attached source of that connector exists", () => {
    const result = resolveActiveOrFirstSourceForConnector(
      "source-1",
      "unknown" as ConnectorId,
      mockSources
    );
    expect(result).toBeUndefined();
  });

  it("returns undefined when activeSourceId is not provided and no matching source exists", () => {
    const result = resolveActiveOrFirstSourceForConnector(
      undefined,
      "unknown" as ConnectorId,
      mockSources
    );
    expect(result).toBeUndefined();
  });

  it("returns the first matching source when no active source is provided", () => {
    const result = resolveActiveOrFirstSourceForConnector(
      undefined,
      "wikidata",
      mockSources
    );
    expect(result).toBeDefined();
    expect(result?.connectorId).toBe("wikidata");
    expect(["source-1", "source-3"]).toContain(result?.sourceId);
  });
});
