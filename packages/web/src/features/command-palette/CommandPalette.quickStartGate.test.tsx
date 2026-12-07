// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CommandPaletteContent } from "./CommandPalette";
import { useCommandPaletteStore } from "./commandPaletteStore";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store/graphStore";
import { runQueryCommand } from "@/entities/query/command/runQueryCommand";
import { byId } from "@/entities/query/model/derivedQuery";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSessionQueryActivityStore } from "@/shared/store/sessionQueryActivityStore";
import { installCommandPaletteDom } from "@/shared/test/commandPaletteDom";

installCommandPaletteDom();

/** PG1: the quick-start rail's gate is an OR of `sceneIsEmpty` and "this session
 * hasn't run a query yet" — the second trigger is what makes it show up in the
 * bootstrapped demo (3 seeds + 3 paths already attached), where `sceneIsEmpty`
 * is never true. Seeds a non-empty scene so `sceneIsEmpty` is provably false
 * throughout, then verifies the session flag alone drives the rail. */
describe("Quick-start rail gate (PG1)", () => {
  beforeEach(() => {
    useGraphStore.setState({ brain: createGraphologyBrain() });
    useCommandPaletteStore.getState().close();
    useSessionQueryActivityStore.setState({ hasRunQuery: false });
    useNamedQueryStore.getState().clear();
    useNamedQueryStore.getState().upsert({
      id: "bootstrap-1",
      handle: "bootstrap_1",
      label: "Bootstrapped seed",
      origin: "user",
      producer: { kind: "pipeline", source: byId(["n1"]), effectors: [] },
    });
  });

  afterEach(() => {
    cleanup();
    useCommandPaletteStore.getState().close();
    useNamedQueryStore.getState().clear();
    vi.restoreAllMocks();
  });

  const renderPalette = () =>
    render(
      <CommandPaletteContent
        sourceId="test-source"
        query=""
        setQuery={() => {}}
        // eslint-disable-next-line jsx-a11y/no-autofocus
        autoFocus
      />
    );

  it("shows the rail in a non-empty scene for a session that hasn't run a query yet", () => {
    expect(useNamedQueryStore.getState().queries).toHaveLength(1); // sceneIsEmpty is false
    renderPalette();

    expect(screen.getByText("Add data")).toBeTruthy();
  });

  it("stops showing the rail once this session has run one query, scene still non-empty", () => {
    const { rerender } = renderPalette();
    expect(screen.getByText("Add data")).toBeTruthy();

    runQueryCommand({ family: "traversal", kind: "hideKind", nodeKind: "Person" });

    rerender(
      <CommandPaletteContent
        sourceId="test-source"
        query=""
        setQuery={() => {}}
        // eslint-disable-next-line jsx-a11y/no-autofocus
        autoFocus
      />
    );

    expect(screen.queryByText("Add data")).toBeNull();
  });
});
