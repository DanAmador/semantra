// @vitest-environment jsdom
// #76 (audit F17): descriptions read as prose, in the UI sans font; monospace is kept for
// data literals only (ids, counts, code). The palette used to set every hint, description
// and meta line in mono, which made a first-timer's reading look like a terminal.
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { PaletteFooter } from "./PaletteFooter";
import { RemoteQueryProposalCard } from "./RemoteQueryProposalCard";
import { CandidateRow } from "./slotComposerKit";
import { SuggestionItem } from "./SuggestionItem";

import type { CommandCandidate } from "@/entities/query/command/text";
import { proposalForPlan } from "@/entities/query/lib/remoteHost";
import type { ConnectorId } from "@/entities/query/model/connector";
import { LOOKUP_LIMIT_DEFAULT } from "@/entities/query/model/remoteQuery";
import { installCommandPaletteDom } from "@/shared/test/commandPaletteDom";
import { Command, CommandList, TooltipProvider } from "@/shared/ui";

installCommandPaletteDom();

afterEach(() => cleanup());

const isMono = (element: Element | null): boolean =>
  Boolean(element?.closest(".font-mono"));

const lookupProposal = (depth: 0 | 1 | 2) =>
  proposalForPlan(
    {
      kind: "remote",
      connectorId: "wikidata" as ConnectorId,
      sourceId: "wd-1",
      sourceName: "Wikidata",
      operation: {
        kind: "lookup",
        entity: { id: "Q7259", label: "Ada Lovelace" },
        depth,
        direction: "both",
        limit: LOOKUP_LIMIT_DEFAULT,
      },
    },
    "Bring Ada Lovelace and its neighbors from Wikidata."
  );

const entityRow: CommandCandidate = {
  id: "wikidata-search:Q7259",
  label: "Ada Lovelace",
  hint: "Q7259 · English mathematician (1815–1852)",
  group: "Structural",
  confidence: 0.97,
  program: { sourceText: "Ada", statements: [] },
  commands: [{ family: "remote", proposal: lookupProposal(0) }],
  diagnostics: [],
  chips: [{ kind: "query", label: "Ada Lovelace" }],
  disabled: false,
};

const renderInList = (node: React.ReactNode) =>
  render(
    <TooltipProvider>
      <Command shouldFilter={false}>
        <CommandList>{node}</CommandList>
      </Command>
    </TooltipProvider>
  );

describe("palette typography (#76)", () => {
  it("an entity row's description is sans; its id stays mono", () => {
    renderInList(
      <SuggestionItem suggestion={entityRow} selected={false} onRun={vi.fn()} onHover={vi.fn()} />
    );
    const description = screen.getByText("English mathematician (1815–1852)");
    expect(isMono(description)).toBe(false);
    expect(isMono(screen.getByText("Q7259"))).toBe(true);
  });

  it("a template row's hint is sans", () => {
    renderInList(
      <SuggestionItem
        suggestion={{ ...entityRow, id: "template-find", hint: "Search your sources", commands: [] }}
        selected={false}
        onRun={vi.fn()}
        onHover={vi.fn()}
      />
    );
    expect(isMono(screen.getByText("Search your sources"))).toBe(false);
  });

  it("the footer's line about the selected row is sans", () => {
    render(
      <PaletteFooter
        tabIsMeaningful={false}
        power={false}
        setPower={vi.fn()}
        activeSuggestion={{ ...entityRow, id: "template-find", hint: "Search your sources", commands: [] }}
      />
    );
    expect(isMono(screen.getByTestId("palette-footer-hint"))).toBe(false);
  });

  it("a slot candidate's description is sans; its trailing id stays mono", () => {
    renderInList(
      <CandidateRow
        selected={false}
        onHover={vi.fn()}
        onSelect={vi.fn()}
        label="Ada Lovelace"
        detail="English mathematician"
        trailing="Q7259"
      />
    );
    expect(isMono(screen.getByText("English mathematician"))).toBe(false);
    expect(isMono(screen.getByText("Q7259"))).toBe(true);
  });

  it("the proposal card's meta line is sans and plain words (no hop jargon); the canonical text stays mono", () => {
    render(<RemoteQueryProposalCard proposal={lookupProposal(1)} />);
    const meta = screen.getByText("and its neighbors, up to 80");
    expect(isMono(meta)).toBe(false);
    expect(document.body.textContent).not.toMatch(/\bhops?\b/);
    expect(isMono(screen.getByText("find Ada Lovelace (Q7259) depth 1"))).toBe(true);
  });
});
