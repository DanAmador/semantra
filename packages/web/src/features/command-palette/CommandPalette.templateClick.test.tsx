// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CommandPaletteContent } from "./CommandPalette";
import { useCommandPaletteStore } from "./commandPaletteStore";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store/graphStore";
import { connectorRegistry, type ConnectorDefinition } from "@/entities/query/model/connector";
import { useViewportControlsStore } from "@/shared/store/viewportControlsStore";
import { installCommandPaletteDom } from "@/shared/test/commandPaletteDom";

installCommandPaletteDom();

// #76: the empty palette leads with `find` (the `seed` row, `find` under a second name, is
// gone). A seed-capable connector is still registered, to prove it no longer brings the row
// back.
const FIND_HINT = "Search your sources and bring an entity into the Scene";

const stubWikidata = (): ConnectorDefinition =>
  ({
    id: "wikidata",
    label: "Wikidata",
    capabilities: new Set(["seed"]),
  }) as unknown as ConnectorDefinition;

// Template rows carry no commands, so `useQueryAuthoring.run()` used to short-circuit them and clicking a quick-start was a dead click; a palette-local intercept prefills the composer stub and keeps focus.
describe("CommandPalette template row click (DX20)", () => {
  beforeEach(() => {
    useGraphStore.setState({ brain: createGraphologyBrain() });
    useCommandPaletteStore.getState().close();
    useViewportControlsStore.getState().setPower(true);
    connectorRegistry.register(stubWikidata());
  });

  afterEach(() => {
    useViewportControlsStore.getState().setPower(false);
    cleanup();
    useCommandPaletteStore.getState().close();
    vi.restoreAllMocks();
  });

  it("prefills the composer with the template stub and keeps focus in the input", () => {
    let query = "";
    const setQuery = vi.fn((next: string) => {
      query = next;
    });

    const { rerender } = render(
      <CommandPaletteContent
        sourceId="test-source"
        query={query}
        setQuery={setQuery}
        // eslint-disable-next-line jsx-a11y/no-autofocus
        autoFocus
      />
    );

    // The empty-scene palette renders the find template row (the hint text also
    // echoes in the footer preview, so grab the one inside a cmdk item).
    const findHints = screen.getAllByText(FIND_HINT);
    const findRow = findHints
      .map((el) => el.closest("[cmdk-item]"))
      .find((el): el is HTMLElement => el !== null);
    expect(findRow).toBeTruthy();
    fireEvent.click(findRow!);

    expect(setQuery).toHaveBeenCalledWith("find ");

    rerender(
      <CommandPaletteContent
        sourceId="test-source"
        query={query}
        setQuery={setQuery}
        // eslint-disable-next-line jsx-a11y/no-autofocus
        autoFocus
      />
    );

    const input = document.querySelector("textarea");
    expect(input).not.toBeNull();
    expect(document.activeElement).toBe(input);

    // The stub must be VISIBLE in the composer, not just pushed to the store; an invisible armed template made the next keystroke parse under a different verb.
    expect((input as HTMLTextAreaElement).value).toBe("find ");
  });

  // Whole-run review, Fix 5: pin a behaviour change nobody's card claimed. Before PG6,
  // Enter on a `template-*` row reached `useQueryAuthoring.run()`, which short-circuits on
  // `commands.length === 0`, so it did nothing and only CLICKS worked (the DX20 case above).
  // PG6's unified dispatch routes Enter through the same `handleSuggestionRun` a click uses,
  // so the very first Enter a first-time user presses on an empty palette now arms the
  // leading template instead of being swallowed. That is the improvement PG6 intended; this
  // test exists so it cannot change again silently.
  it("Enter on the empty palette arms the leading template, as a click on it would", () => {
    let query = "";
    const setQuery = vi.fn((next: string) => {
      query = next;
    });

    render(
      <CommandPaletteContent
        sourceId="test-source"
        query={query}
        setQuery={setQuery}
        // eslint-disable-next-line jsx-a11y/no-autofocus
        autoFocus
      />
    );

    // With Query syntax on, the leading row is PG1's `find` row. It is the row the footer
    // is describing, so it is the row Enter promises to run. (The tour leads the list but must be
    // picked, so it is not the row a bare Enter runs: ticket semantra/quiet-scene/133.)
    const leadingRow = document.querySelector('[cmdk-item][aria-selected="true"]');
    expect(leadingRow?.textContent).toContain(FIND_HINT);
    expect(document.body.textContent).not.toMatch(/\bseed\b/);

    const input = document.querySelector("textarea") as HTMLTextAreaElement;
    fireEvent.keyDown(input, { key: "Enter" });

    // Byte for byte what the CLICK above produces: one dispatch, one outcome.
    expect(setQuery).toHaveBeenCalledWith("find ");
  });
});
