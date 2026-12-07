// @vitest-environment jsdom
// PG-final-fixes finding 2: `noMatchFallback`'s first row (`id: "no-match-note"`) is
// `disabled: true` so keyboard nav skips it, but a mouse hover used to call `onHover`
// (→ `setSelectedIndex(0)`) regardless of `disabled`. That leaves the disabled row
// selected, so `useQueryAuthoring`'s `run()` rejects it as non-runnable and Enter
// silently does nothing for a mouse user who merely hovered across it. This pins the
// real `SuggestionItem` component (not a re-implementation) directly: `onHover` must
// fire for an enabled row and must NOT fire for a disabled one.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { prepareEntityRows } from "./oneEnterLookup";
import { SuggestionItem } from "./SuggestionItem";

import { type CommandCandidate } from "@/entities/query/command/text";
import { proposalForPlan } from "@/entities/query/lib/remoteHost";
import type { ConnectorId } from "@/entities/query/model/connector";
import { LOOKUP_LIMIT_DEFAULT } from "@/entities/query/model/remoteQuery";
import { askRowCandidate } from "@/features/query-planner/askRow";
import { PHONE_QUERY } from "@/shared/hooks/useIsPhone";
import { installCommandPaletteDom } from "@/shared/test/commandPaletteDom";
import { Command, CommandList, TooltipProvider } from "@/shared/ui";

installCommandPaletteDom();

afterEach(() => cleanup());

const baseCandidate: CommandCandidate = {
  id: "structural-find-volcano",
  label: "find volcano",
  hint: "Search your sources and bring an entity into the Scene",
  group: "Structural",
  confidence: 1,
  program: { sourceText: "find volcano", statements: [] },
  commands: [],
  diagnostics: [],
  chips: [],
  disabled: false,
};

const disabledNoteCandidate: CommandCandidate = {
  ...baseCandidate,
  id: "no-match-note",
  label: 'No matches for "volcano"',
  hint: "Try one of these",
  disabled: true,
};

const renderItem = (
  suggestion: CommandCandidate,
  onHover = vi.fn(),
  onRun = vi.fn(),
  selected = false
) => {
  render(
    <TooltipProvider>
      <Command shouldFilter={false}>
        <CommandList>
          <SuggestionItem
            suggestion={suggestion}
            selected={selected}
            onRun={onRun}
            onHover={onHover}
          />
        </CommandList>
      </Command>
    </TooltipProvider>
  );
  return { onHover, onRun };
};

describe("SuggestionItem hover selection (PG-final-fixes finding 2)", () => {
  it("calls onHover when the pointer moves over an enabled row", () => {
    const { onHover } = renderItem(baseCandidate);
    fireEvent.mouseMove(screen.getByText(baseCandidate.label), { movementX: 3, movementY: 1 });
    expect(onHover).toHaveBeenCalledTimes(1);
  });

  it("does NOT call onHover when the row only appears under a still pointer", () => {
    // The list opening under a resting cursor sends enter events with no movement: Enter must
    // still run the row the keyboard points at (it ran the third search result before).
    const { onHover } = renderItem(baseCandidate);
    const row = screen.getByText(baseCandidate.label);
    fireEvent.mouseEnter(row);
    fireEvent.mouseMove(row, { movementX: 0, movementY: 0 });
    expect(onHover).not.toHaveBeenCalled();
  });

  it("does NOT call onHover when hovering a disabled row (the no-match note)", () => {
    const { onHover } = renderItem(disabledNoteCandidate);
    fireEvent.mouseMove(screen.getByText(disabledNoteCandidate.label), { movementX: 3, movementY: 1 });
    expect(onHover).not.toHaveBeenCalled();
  });
});

// #60: a plain search's entity rows run their entity WITH its neighbors on Enter. The row
// under the cursor says so; the others stay quiet so six results don't repeat it six times.
describe("SuggestionItem — one-Enter cue (#60)", () => {
  const entityRow: CommandCandidate = {
    ...baseCandidate,
    id: "wikidata-search:Q7259",
    label: "Ada Lovelace",
    hint: "Q7259 · English mathematician",
    commands: [
      {
        family: "remote",
        proposal: proposalForPlan(
          {
            kind: "remote",
            connectorId: "wikidata" as ConnectorId,
            sourceId: "wd-1",
            sourceName: "Wikidata",
            operation: {
              kind: "lookup",
              entity: { id: "Q7259", label: "Ada Lovelace" },
              depth: 0,
              direction: "both",
              limit: LOOKUP_LIMIT_DEFAULT,
            },
          },
          "Bring Ada Lovelace into the Scene from Wikidata."
        ),
      },
    ],
    chips: [{ kind: "query", label: "Ada Lovelace" }],
  };

  const asRun = (row: CommandCandidate) =>
    prepareEntityRows([row], { mode: "run", lookupHostSourceId: "wd-1" })[0]!;

  it("the selected one-Enter row says Enter brings the neighbors too", () => {
    renderItem(asRun(entityRow), vi.fn(), vi.fn(), true);
    expect(screen.getByText("with neighbors")).toBeTruthy();
  });

  it("an unselected one-Enter row stays quiet", () => {
    renderItem(asRun(entityRow), vi.fn(), vi.fn(), false);
    expect(screen.queryByText("with neighbors")).toBeNull();
  });

  it("a held row (previous text) makes no promise either", () => {
    const [pending] = prepareEntityRows([entityRow], { mode: "pending", lookupHostSourceId: "wd-1" });
    renderItem(pending!, vi.fn(), vi.fn(), true);
    expect(screen.queryByText("with neighbors")).toBeNull();
  });

  it("a selected entity row that pins makes no such promise", () => {
    renderItem(entityRow, vi.fn(), vi.fn(), true);
    expect(screen.queryByText("with neighbors")).toBeNull();
  });
});

describe("SuggestionItem: the Ask row's key", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("names its key on a desktop", () => {
    renderItem(askRowCandidate("who built the engine"));
    expect(screen.getByText("⌘↵")).toBeTruthy();
  });

  it("names no key on a phone, which has none", () => {
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query === PHONE_QUERY,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    renderItem(askRowCandidate("who built the engine"));
    expect(screen.queryByText("⌘↵")).toBeNull();
  });
});
