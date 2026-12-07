// @vitest-environment jsdom
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useComposerParseState } from "./useComposerParseState";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store/graphStore";
import { useOntologySchemaStore } from "@/entities/ontology/store/ontologySchemaStore";
import { LOOKUP_LIMIT_DEFAULT } from "@/entities/query/model/remoteQuery";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";

// `commandIndex.ts` caches Fuse documents by object identity keyed on `context.entities`;
// text-only typing must reuse the same `parserContext` object, a real entity-set change must produce a new one.
describe("useComposerParseState parserContext referential stability (QA4)", () => {
  beforeEach(() => {
    useGraphStore.setState({ brain: createGraphologyBrain() });
    useOntologySchemaStore.getState().clearOntology();
    useSceneDataSourceStore.getState().clearAll();
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  // `brain.ingest` (via @semantra/core's `runIngestBase`) is async — the actual
  // node upserts (and thus the `nodeAdded` events `useGraphEntities` listens
  // for) land after a microtask hop. Await settling before asserting.
  const seedNodes = async (ids: string[]) => {
    await act(async () => {
      useGraphStore.getState().ingest(
        {
          nodes: ids.map((id) => ({ id, label: id, type: "Person" })),
          links: [],
        },
        { replace: true }
      );
      await Promise.resolve();
      await Promise.resolve();
    });
  };

  it("keeps the SAME parserContext object across typed-text changes (no entity change)", async () => {
    await seedNodes(["n1", "n2"]);

    const { result, rerender } = renderHook(
      (props: { value: string }) =>
        useComposerParseState({ value: props.value, focused: false, caret: 0 }),
      { initialProps: { value: "high" } }
    );

    await waitFor(() => expect(result.current.parserContext.entities).toHaveLength(2));
    const first = result.current.parserContext;

    rerender({ value: "highlight Person" });
    const second = result.current.parserContext;

    rerender({ value: "highlight Person +1 neighbor" });
    const third = result.current.parserContext;

    expect(second).toBe(first);
    expect(third).toBe(first);
  });

  it("produces a NEW parserContext object when the graph entity set changes", async () => {
    await seedNodes(["n1", "n2"]);

    const { result, rerender } = renderHook(
      (props: { value: string }) =>
        useComposerParseState({ value: props.value, focused: false, caret: 0 }),
      { initialProps: { value: "highlight Person" } }
    );

    await waitFor(() => expect(result.current.parserContext.entities).toHaveLength(2));
    const before = result.current.parserContext;
    const beforeEntities = before.entities;

    await seedNodes(["n1", "n2", "n3"]);
    rerender({ value: "highlight Person" });

    await waitFor(() => expect(result.current.parserContext.entities).toHaveLength(3));
    const after = result.current.parserContext;

    expect(after).not.toBe(before);
    expect(after.entities).not.toBe(beforeEntities);
    expect(after.entities.map((e) => e.id)).toEqual(["n1", "n2", "n3"]);
  });
});

// A reloaded workspace (no `entityLabels` prop at all) must still pill an entity ref: the label
// comes from the persisted remote plan itself via `entityLabelsFromPlan`, not a session-supplied map.
describe("useComposerParseState entity-ref pills from persisted remote plans (Task 6)", () => {
  beforeEach(() => {
    useGraphStore.setState({ brain: createGraphologyBrain() });
    useOntologySchemaStore.getState().clearOntology();
    useSceneDataSourceStore.getState().clearAll();
    useNamedQueryStore.getState().clear();
  });

  afterEach(() => {
    useNamedQueryStore.getState().clear();
    vi.clearAllMocks();
  });

  it("pills `Label (Id)` using labels derived from a persisted remote plan, with no session entityLabels", () => {
    useNamedQueryStore.getState().upsert({
      id: "wikidata:seed:Q7259",
      handle: "wikidataseedq7259",
      producer: {
        kind: "remote",
        plan: {
          kind: "remote",
          connectorId: "wikidata",
          sourceId: "source-1",
          sourceName: "Wikidata",
          operation: {
            kind: "lookup",
            entity: { id: "Q7259", label: "Ada Lovelace" },
            depth: 0,
            direction: "both",
            limit: LOOKUP_LIMIT_DEFAULT,
          },
        },
      },
    });

    const { result } = renderHook(() =>
      useComposerParseState({
        value: "find Ada Lovelace (Q7259) ",
        focused: false,
        caret: 0,
      })
    );

    const refPill = result.current.segments.find(
      (seg) => seg.kind === "pill" && seg.token.refId === "Q7259"
    );
    expect(refPill).toBeDefined();
    expect(refPill).toMatchObject({
      kind: "pill",
      token: { refId: "Q7259", label: "Ada Lovelace" },
    });
  });
});
