// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, beforeEach } from "vitest";

import { selectionKey, useTourSnapshot } from "./useTourSnapshot";

import { useHoverStore } from "@/entities/brain/store/hoverStore";
import { byKind } from "@/entities/query/model/derivedQuery";
import type { NamedQuery } from "@/entities/query/model/namedQuery";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useCommandPaletteStore } from "@/features/command-palette/commandPaletteStore";
import { useSelectionStore } from "@/features/interaction/state/selectionStore";
import { useDockStore } from "@/features/scene/dock/dockStore";
import { INSPECTOR_PANEL_ID } from "@/features/shell/inspector/openInspector";

const BASELINE = { structural: 0, disabled: 0, settled: true, selection: "" };

const pipeline = (id: string, handle: string): NamedQuery => ({
  id,
  handle,
  producer: { kind: "pipeline", source: byKind("Person"), effectors: [] },
});

describe("useTourSnapshot", () => {
  beforeEach(() => {
    useHoverStore.setState({ hoveredEdgeKeys: new Set() });
    useCommandPaletteStore.setState({ isOpen: false });
    useDockStore.setState({ visiblePanelIds: [] });
    useSelectionStore.getState().clear("all");
    useNamedQueryStore.getState().clear();
  });

  afterEach(() => {
    cleanup();
    useDockStore.setState({ visiblePanelIds: [] });
    useSelectionStore.getState().clear("all");
  });

  it("reports hovered edges", () => {
    useHoverStore.setState({ hoveredEdgeKeys: new Set(["e1", "e2"]) });
    const { result } = renderHook(() => useTourSnapshot(BASELINE));
    expect(result.current.hoveredEdgeCount).toBe(2);
  });

  // In Explore the Inspector is open from the start, so "open" alone would pass the gate at once:
  // it means visible AND a node selected (spec §11, R20).
  it("reports the Inspector open only when it is visible and a node is selected", () => {
    const { result } = renderHook(() => useTourSnapshot(BASELINE));
    expect(result.current.inspectorOpen).toBe(false);

    act(() => useDockStore.setState({ visiblePanelIds: [INSPECTOR_PANEL_ID] }));
    expect(result.current.inspectorOpen).toBe(false);

    act(() => useSelectionStore.getState().applyNodes(new Set(["ada"]), "replace"));
    expect(result.current.inspectorOpen).toBe(true);
  });

  it("is false when a node is selected but the Inspector is not visible", () => {
    act(() => useSelectionStore.getState().applyNodes(new Set(["ada"]), "replace"));
    const { result } = renderHook(() => useTourSnapshot(BASELINE));
    expect(result.current.inspectorOpen).toBe(false);
  });

  it("keys the selection, and the baseline's selection rides through", () => {
    act(() => useSelectionStore.getState().applyNodes(new Set(["b", "a"]), "replace"));
    const { result } = renderHook(() => useTourSnapshot({ ...BASELINE, selection: selectionKey(new Set(["a"])) }));
    expect(result.current.selectionKey).toBe(selectionKey(new Set(["a", "b"])));
    expect(result.current.selectionKeyAtStepStart).toBe("a");
  });

  it("reports palette state and carries the baseline through", () => {
    useCommandPaletteStore.setState({ isOpen: true });
    const { result } = renderHook(() =>
      useTourSnapshot({ structural: 4, disabled: 1, settled: false }),
    );
    expect(result.current.paletteOpen).toBe(true);
    expect(result.current.structuralQueryCountAtStepStart).toBe(4);
    expect(result.current.disabledQueryCountAtStepStart).toBe(1);
    expect(result.current.blockSettled).toBe(false);
  });

  // Pins Fix 1: `structuralQueryCount` and `disabledQueryCount` must partition the
  // same population (serializable + user-authored + structural), differing only on
  // `enabled`. The `attach:` row is `isSerializableQuery` (id-prefix allow-list)
  // and defaults to `queryRole() === "structural"` despite its explicit
  // `origin: "system"`, so only the `isUserQuery` conjunct excludes it. Before the
  // fix, `disabledQueryCount` was missing that conjunct, so a disabled system row
  // like this would inflate `disabledQueryCount` without ever having counted
  // toward `structuralQueryCount` — a gate firing off machinery state, not visitor
  // action.
  it("partitions structural user queries into enabled vs. disabled, excluding a disabled system row from both", () => {
    const store = useNamedQueryStore.getState();
    store.upsert(pipeline("q-enabled", "enabled1"));
    store.upsert({ ...pipeline("q-disabled", "disabled1"), enabled: false });
    store.upsert({
      id: "attach:src-1",
      handle: "attachsrc1",
      origin: "system",
      enabled: false,
      producer: { kind: "pipeline", source: byKind("Person"), effectors: [] },
    });

    const { result } = renderHook(() => useTourSnapshot(BASELINE));

    expect(result.current.structuralQueryCount).toBe(1);
    expect(result.current.disabledQueryCount).toBe(1);
  });

  // Review M5: `material-added` counts only the VISITOR's own queries, those
  // outside the tour's universe. The beat's own reconcile switches tour queries
  // on and off and must not move this count, which is what lets the gate fire
  // for an Expand made while the beat is still loading.
  it("counts only queries outside the sequence's universe toward material added", () => {
    const named = useNamedQueryStore.getState();
    named.upsert(pipeline("q-tour", "tourquery"));
    named.upsert(pipeline("q-visitor", "visitorexpand"));

    const { result } = renderHook(() => useTourSnapshot(BASELINE, new Set(["tourquery"])));

    expect(result.current.structuralQueryCount).toBe(1);
  });
});
