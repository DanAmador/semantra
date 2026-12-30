// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Real `parseCommandText` never sees `namedQueries` today, so a live `@handle`
// row can't be produced end-to-end here. Stub the parser to hand back a fixed
// list: one handle-shaped row and one plain row, to prove the dial reorders them.
vi.mock("@/entities/query/command/text", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/entities/query/command/text")>();
  const fixedCandidates: import("@/entities/query/command/text").CommandCandidate[] = [
    {
      id: "entity-row",
      label: "Ada Lovelace",
      group: "Traversal",
      confidence: 1,
      program: { sourceText: "", statements: [] },
      commands: [],
      diagnostics: [],
      chips: [],
      disabled: false,
    },
    {
      id: "handle-row",
      label: "apply @ada",
      group: "Traversal",
      confidence: 1,
      program: {
        sourceText: "@ada",
        statements: [
          {
            sourceText: "@ada",
            sourceLabel: "@ada",
            source: { kind: "byQueryResult", queryId: "named:q-ada" },
            effectors: [],
            diagnostics: [],
            commands: [],
            chips: [],
            disabled: false,
          },
        ],
      },
      commands: [],
      diagnostics: [],
      chips: [],
      disabled: false,
    },
  ];
  return {
    ...actual,
    parseCommandText: () => fixedCandidates,
  };
});

import { CommandPaletteContent } from "./CommandPalette";
import { useCommandPaletteStore } from "./commandPaletteStore";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store/graphStore";
import { byKind } from "@/entities/query/model/derivedQuery";
import type { NamedQuery } from "@/entities/query/model/namedQuery";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useViewportControlsStore } from "@/shared/store/viewportControlsStore";
import { installCommandPaletteDom } from "@/shared/test/commandPaletteDom";

const namedQuery = (id: string, handle: string): NamedQuery => ({
  id,
  handle,
  producer: { kind: "pipeline", source: byKind("Person"), effectors: [] },
});

installCommandPaletteDom();

// The power/streamline dial toggle: the footer control flips `viewportControlsStore.power`, and that flip alone reorders the same suggestion list.
describe("CommandPalette power dial toggle (UX5-M2)", () => {
  beforeEach(() => {
    useGraphStore.setState({ brain: createGraphologyBrain() });
    useCommandPaletteStore.getState().close();
    useViewportControlsStore.getState().setPower(false);
    // Non-empty scene so the query-typing branch (not the template branch)
    // renders and `parseCommandText` is exercised.
    useNamedQueryStore.setState({ queries: [namedQuery("q-ada", "ada")] });
  });

  afterEach(() => {
    cleanup();
    useCommandPaletteStore.getState().close();
    useViewportControlsStore.getState().setPower(false);
    useNamedQueryStore.setState({ queries: [] });
    vi.restoreAllMocks();
  });

  it("renders the Power toggle with an accessible pressed state, off by default", () => {
    render(
      <CommandPaletteContent
        sourceId="test-source"
        query="Ada Lovelace"
        setQuery={() => {}}
      />
    );

    const toggle = screen.getByRole("button", { name: "Query syntax" });
    expect(toggle.getAttribute("aria-pressed")).toBe("false");
  });

  it("clicking the toggle flips the store and re-orders suggestions handle-first", () => {
    render(
      <CommandPaletteContent
        sourceId="test-source"
        query="Ada Lovelace"
        setQuery={() => {}}
      />
    );

    // Power off: the ranked order stands, entity row leads, handle row follows.
    const rowsBefore = screen
      .getAllByRole("option")
      .map((el) => el.getAttribute("data-value"));
    // The planner's Ask row always sits last, apart from the ranked rows.
    expect(rowsBefore).toEqual(["entity-row", "handle-row", "ask:plan"]);

    const toggle = screen.getByRole("button", { name: "Query syntax" });
    fireEvent.click(toggle);

    expect(useViewportControlsStore.getState().power).toBe(true);
    expect(toggle.getAttribute("aria-pressed")).toBe("true");

    const rowsAfter = screen
      .getAllByRole("option")
      .map((el) => el.getAttribute("data-value"));
    expect(rowsAfter).toEqual(["handle-row", "entity-row", "ask:plan"]);
  });

  it("lists the grammar starters before typing only while it is on", () => {
    const starters = () => document.querySelectorAll('[cmdk-item][data-value^="template-"]').length;
    render(<CommandPaletteContent sourceId="test-source" query="" setQuery={() => {}} />);
    expect(starters()).toBe(0);
    fireEvent.click(screen.getByRole("button", { name: "Query syntax" }));
    expect(starters()).toBeGreaterThan(0);
  });
});
