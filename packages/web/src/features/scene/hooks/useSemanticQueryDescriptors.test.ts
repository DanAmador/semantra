// @vitest-environment jsdom
import { renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { useSemanticQueryDescriptors } from "./useSemanticQueryDescriptors";

import { readSemanticQueryParams } from "@/entities/query/model/semanticQuery";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";


afterEach(() => {
  useNamedQueryStore.getState().clear();
});

describe("useSemanticQueryDescriptors — anchor-sink flow-through", () => {
  it("surfaces anchorNodeId + mode:'sink' for an anchor-sink query id", () => {
    useNamedQueryStore.getState().upsert({
      id: "wikidata:anchor-sink:Q42",
      handle: "wikidata_anchor_sink_q42",
      label: "Sink: similar to Douglas Adams",
      origin: "user",
      producer: {
        kind: "sink",
        text: "Douglas Adams",
        threshold01: 0.5,
        limit: 50,
        scope: "attached-scene",
      },
    });

    const { result } = renderHook(() => useSemanticQueryDescriptors());
    const descriptor = result.current.find((d) => d.id === "wikidata:anchor-sink:Q42");
    expect(descriptor).toBeDefined();

    const params = readSemanticQueryParams(descriptor!);
    expect(params?.anchorNodeId).toBe("Q42");
    expect(params?.mode).toBe("sink");
    expect(params?.sinkId).toBe("wikidata:anchor-sink:Q42");
  });

  it("leaves a plain semantic query without anchor params", () => {
    useNamedQueryStore.getState().upsert({
      id: "semantic-text-1",
      handle: "semantic_text_1",
      label: "space opera",
      origin: "user",
      producer: {
        kind: "sink",
        text: "space opera",
        threshold01: 0.4,
        limit: 50,
        scope: "attached-scene",
      },
    });

    const { result } = renderHook(() => useSemanticQueryDescriptors());
    const descriptor = result.current.find((d) => d.id === "semantic-text-1");
    const params = readSemanticQueryParams(descriptor!);
    expect(params?.anchorNodeId).toBeUndefined();
    expect(params?.mode).toBeUndefined();
  });
});
