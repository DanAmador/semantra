// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CommandPaletteContent } from "./CommandPalette";
import { useCommandPaletteStore } from "./commandPaletteStore";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store/graphStore";
import { byId } from "@/entities/query/model/derivedQuery";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { installCommandPaletteDom } from "@/shared/test/commandPaletteDom";

installCommandPaletteDom();

/** The first things to try belong to a Scene with nothing in it. */
describe("Quick-start rail gate (PG1)", () => {
  beforeEach(() => {
    useGraphStore.setState({ brain: createGraphologyBrain() });
    useCommandPaletteStore.getState().close();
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

  it("is there while the Scene is empty, and gone once it holds something", () => {
    const { unmount } = renderPalette();
    expect(screen.queryByText("Add data")).toBeNull();
    unmount();

    useNamedQueryStore.getState().clear();
    renderPalette();
    expect(screen.getByText("Add data")).toBeTruthy();
  });
});
