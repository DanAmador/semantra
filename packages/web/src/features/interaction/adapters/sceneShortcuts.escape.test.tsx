// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useKeyboardAdapter } from "./useKeyboardAdapter";

import { byId, pathThrough } from "@/entities/query/model/derivedQuery";
import type { NamedQuery } from "@/entities/query/model/namedQuery";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useInteractionHubStore } from "@/features/interaction/state/interactionHubStore";
import { useInteractivePathStore } from "@/features/interaction/state/interactivePathStore";
import { __resetQueryHistoryForTest, undo } from "@/features/interaction/state/queryHistoryStore";
import { useSelectionStore } from "@/features/interaction/state/selectionStore";

const Harness = () => {
  useKeyboardAdapter();
  return null;
};

const pathQuery = (id: string): NamedQuery => ({
  id,
  handle: id.replace(":", "_"),
  label: `Path: ${id}`,
  origin: "user",
  action: "highlight",
  target: "both",
  enabled: true,
  producer: { kind: "pipeline", source: pathThrough([byId(["a"]), byId(["b"])], []), effectors: [] },
});

const paths = () => useNamedQueryStore.getState().queries.filter((query) => query.id.startsWith("path:")).map((query) => query.id);
const escape = () => document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

describe("Escape steps back through what was added, newest first", () => {
  // The hub's clear is the selection step: stand in for it by emptying the selection.
  const dispatch = vi.fn(() => useSelectionStore.getState().clear("all"));

  beforeEach(() => {
    __resetQueryHistoryForTest();
    useNamedQueryStore.getState().clear();
    dispatch.mockClear();
    vi.spyOn(useInteractionHubStore.getState(), "dispatch").mockImplementation(dispatch);
    render(<Harness />);
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    useNamedQueryStore.getState().clear();
    useSelectionStore.getState().clear("all");
    useInteractivePathStore.getState().deactivate();
  });

  it("select, find a path, Escape twice: the path goes, then the selection; a third Escape does nothing", async () => {
    useSelectionStore.getState().applyNodes(new Set(["a", "b"]));
    useNamedQueryStore.getState().upsert(pathQuery("path:1"));

    escape();
    expect(paths()).toEqual([]);
    expect(dispatch).not.toHaveBeenCalled();
    expect(useSelectionStore.getState().nodes.size).toBe(2);

    escape();
    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(useSelectionStore.getState().nodes.size).toBe(0);

    escape();
    expect(paths()).toEqual([]);
    expect(useSelectionStore.getState().nodes.size).toBe(0);
  });

  it("with two paths on screen the newest goes first", () => {
    useNamedQueryStore.getState().upsert(pathQuery("path:1"));
    useNamedQueryStore.getState().upsert(pathQuery("path:2"));
    escape();
    expect(paths()).toEqual(["path:1"]);
    escape();
    expect(paths()).toEqual([]);
    expect(dispatch).not.toHaveBeenCalled();
  });

  it("a path switched off is not on screen, so Escape leaves it and clears the selection", () => {
    useNamedQueryStore.getState().upsert({ ...pathQuery("path:1"), enabled: false });
    escape();
    expect(paths()).toEqual(["path:1"]);
    expect(dispatch).toHaveBeenCalledTimes(1);
  });

  it("a fetched Wikidata path fades nothing, so Escape leaves it and clears the selection", () => {
    useNamedQueryStore.getState().upsert({
      id: "path:wd",
      handle: "path_wd",
      label: "Find path: Ada to Babbage",
      origin: "user",
      enabled: true,
      producer: {
        kind: "remote",
        plan: { connectorId: "wikidata", operation: { kind: "path", sources: [{ id: "Q7259", label: "Ada" }], targets: [{ id: "Q46633", label: "Babbage" }] } },
      },
    } as unknown as NamedQuery);
    escape();
    expect(paths()).toEqual(["path:wd"]);
    expect(dispatch).toHaveBeenCalledTimes(1);
  });

  it("a path that dims instead of highlighting fades nothing, so Escape leaves it", () => {
    useNamedQueryStore.getState().upsert({ ...pathQuery("path:1"), action: "dim" });
    escape();
    expect(paths()).toEqual(["path:1"]);
    expect(dispatch).toHaveBeenCalledTimes(1);
  });

  it("a path being drawn keeps Escape: the hub cancels it, the finished path stays", () => {
    useNamedQueryStore.getState().upsert(pathQuery("path:1"));
    useInteractivePathStore.getState().activate("a");
    escape();
    expect(paths()).toEqual(["path:1"]);
    expect(dispatch).toHaveBeenCalledTimes(1);
  });

  it("Cmd+Z after Escape brings the path back: Escape is the same step as its undo", async () => {
    useNamedQueryStore.getState().upsert(pathQuery("path:1"));
    await settle();
    escape();
    await settle();
    expect(paths()).toEqual([]);
    await undo();
    expect(paths()).toEqual(["path:1"]);
  });
});
