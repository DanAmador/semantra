// The Enter branch's runnability gate. PG6 unified Enter so every row dispatches through
// the same `handleSuggestionRun` a click uses — but `handleSuggestionRun` routes the four
// special id prefixes BEFORE any runnability check, so an unconditional dispatch makes Enter
// act on a row the palette itself considers non-runnable. Selection can legitimately land on
// such a row: `resolvePaletteSelectionIndex` falls back to index 0 when nothing in the list
// is runnable.
import { describe, expect, it, vi } from "vitest";

import { handlePaletteKeyDown, type PaletteKeyDownDeps } from "./handlePaletteKeyDown";
import { prepareEntityRows } from "./oneEnterLookup";

import type { CommandCandidate } from "@/entities/query/command/text";
import { proposalForPlan } from "@/entities/query/lib/remoteHost";
import type { ConnectorId } from "@/entities/query/model/connector";
import { LOOKUP_LIMIT_DEFAULT } from "@/entities/query/model/remoteQuery";

const candidate = (id: string, disabled = false): CommandCandidate => ({
  id,
  label: id,
  group: "Structural",
  confidence: 1,
  program: { sourceText: id, statements: [] },
  commands: [],
  diagnostics: [],
  chips: [],
  disabled,
});

const keyEvent = (key: string) => {
  const preventDefault = vi.fn();
  return {
    event: { key, preventDefault } as unknown as Parameters<typeof handlePaletteKeyDown>[0],
    preventDefault,
  };
};
const enterEvent = () => keyEvent("Enter");

const deps = (
  activeSuggestion: CommandCandidate | undefined,
  isRunnable: (candidate: CommandCandidate) => boolean,
  activePicked = false
) => {
  const handleSuggestionRun = vi.fn();
  const pinEntity = vi.fn();
  const setQuery = vi.fn();
  const onKeyDown = vi.fn();
  return {
    handleSuggestionRun,
    pinEntity,
    setQuery,
    onKeyDown,
    deps: {
      composerState: {
        value: "draft",
        wordDraft: "draft",
        deletePillBefore: () => false,
        textareaRef: { current: null },
      } as unknown as PaletteKeyDownDeps["composerState"],
      activeSuggestion,
      isRunnable,
      activePicked,
      tripleSlot: null,
      inline: false,
      handleSuggestionRun,
      pinEntity,
      applySharedTemplateBranch: () => false,
      setQuery,
      onKeyDown,
    } satisfies PaletteKeyDownDeps,
  };
};

describe("handlePaletteKeyDown — Enter", () => {
  it("dispatches the selected row when it is runnable", () => {
    const { event, preventDefault } = enterEvent();
    const row = candidate("wikidata-search:Q5");
    const { deps: d, handleSuggestionRun, onKeyDown } = deps(row, () => true);

    handlePaletteKeyDown(event, d);

    expect(handleSuggestionRun).toHaveBeenCalledWith(row);
    expect(preventDefault).toHaveBeenCalled();
    expect(onKeyDown).not.toHaveBeenCalled();
  });

  it("does NOT dispatch a row the palette considers non-runnable", () => {
    // The index-0 fallback can point the selection at a row nothing would run: a disabled
    // note row (`noMatchFallback`), or an entity row carrying no commands. Enter there must
    // be inert, not a silent side-effect through `routeSpecialCandidate`, which runs before
    // any runnability check.
    const { event, preventDefault } = enterEvent();
    const row = candidate("wikidata-search:Q5", true);
    const { deps: d, handleSuggestionRun, onKeyDown } = deps(row, () => false);

    handlePaletteKeyDown(event, d);

    expect(handleSuggestionRun).not.toHaveBeenCalled();
    // Still consumed. cmdk's root handles Enter itself unless the event is already
    // defaultPrevented, and its handler fires the selected item's `onSelect` — the same
    // `handleSuggestionRun` we just declined. Declining without preventing default would
    // hand the row straight to that ungated second dispatch.
    expect(preventDefault).toHaveBeenCalled();
    expect(onKeyDown).not.toHaveBeenCalled();
  });

  // N1 (round 3): a row the parser only guessed at runs on Enter only once the user picked it.
  it("N1 (round 3). does NOT run a fuzzy row that is only the default, but still consumes Enter", () => {
    const { event, preventDefault } = enterEvent();
    const row = { ...candidate("text:primary:Dim Sum"), resolution: "fuzzy" as const };
    const { deps: d, handleSuggestionRun, onKeyDown } = deps(row, () => true, false);

    handlePaletteKeyDown(event, d);

    expect(handleSuggestionRun).not.toHaveBeenCalled();
    expect(preventDefault).toHaveBeenCalled();
    expect(onKeyDown).not.toHaveBeenCalled();
  });

  it("N1 (round 3). runs a fuzzy row the user picked", () => {
    const { event } = enterEvent();
    const row = { ...candidate("text:primary:Dim Sum"), resolution: "fuzzy" as const };
    const { deps: d, handleSuggestionRun } = deps(row, () => true, true);

    handlePaletteKeyDown(event, d);

    expect(handleSuggestionRun).toHaveBeenCalledWith(row);
  });

  it.each(["explicit", "exact", "typo"] as const)(
    "N1 (round 3). runs an unpicked %s row",
    (resolution) => {
      const { event } = enterEvent();
      const row = { ...candidate("text:primary:dim human"), resolution };
      const { deps: d, handleSuggestionRun } = deps(row, () => true, false);

      handlePaletteKeyDown(event, d);

      expect(handleSuggestionRun).toHaveBeenCalledWith(row);
    }
  );

  it("falls through when no row is selected at all", () => {
    const { event } = enterEvent();
    const { deps: d, handleSuggestionRun, onKeyDown } = deps(undefined, () => true);

    handlePaletteKeyDown(event, d);

    expect(handleSuggestionRun).not.toHaveBeenCalled();
    expect(onKeyDown).toHaveBeenCalled();
  });
});

/** An entity-search row as the connector mints it. */
const connectorRow = (id = "wikidata-search:Q5", entity = { id: "Q5", label: "human" }): CommandCandidate => ({
  ...candidate(id),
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
            entity,
            depth: 0,
            direction: "both",
            limit: LOOKUP_LIMIT_DEFAULT,
          },
        },
        `Bring ${entity.label} into the Scene from Wikidata.`
      ),
    },
  ],
});

/** The same row as the plain-search list shows it, searched from the lookup host. */
const oneEnterRow = (host = "wd-1") =>
  prepareEntityRows([connectorRow()], { mode: "run", lookupHostSourceId: host })[0]!;

describe("handlePaletteKeyDown — one-Enter entity rows (#60)", () => {
  it("Enter runs a picked row through the same dispatch a click uses", () => {
    const { event, preventDefault } = enterEvent();
    const row = oneEnterRow();
    const { deps: d, handleSuggestionRun, pinEntity } = deps(row, () => true, true);

    handlePaletteKeyDown(event, d);

    expect(handleSuggestionRun).toHaveBeenCalledWith(row);
    expect(pinEntity).not.toHaveBeenCalled();
    expect(preventDefault).toHaveBeenCalled();
  });

  it("Tab pins the entity into the phrase instead of running it", () => {
    const { event, preventDefault } = keyEvent("Tab");
    const row = oneEnterRow();
    const { deps: d, handleSuggestionRun, pinEntity, setQuery } = deps(row, () => true);

    handlePaletteKeyDown(event, d);

    expect(pinEntity).toHaveBeenCalledWith(row);
    expect(handleSuggestionRun).not.toHaveBeenCalled();
    // Not the old label-only fallback, which threw the resolved id away.
    expect(setQuery).not.toHaveBeenCalled();
    expect(preventDefault).toHaveBeenCalled();
  });

  it("Tab pins even when a self-pilled word left a subject slot open", () => {
    // `volcano` can self-pill as a known kind, which opens a subject slot; there the generic
    // triple branch would hand the row to `handleSuggestionRun`, which now RUNS it.
    const { event } = keyEvent("Tab");
    const row = oneEnterRow();
    const { deps: d, handleSuggestionRun, pinEntity } = deps(row, () => true);

    handlePaletteKeyDown(event, {
      ...d,
      tripleSlot: { slot: "subject", draft: "volcano", span: [0, 7] } as unknown as NonNullable<
        PaletteKeyDownDeps["tripleSlot"]
      >,
    });

    expect(pinEntity).toHaveBeenCalledWith(row);
    expect(handleSuggestionRun).not.toHaveBeenCalled();
  });
});

describe("handlePaletteKeyDown — Tab never corrupts or pins stale (#60 review I1, I3, M5)", () => {
  it("does nothing on a row that still answers the previous text", () => {
    const { event, preventDefault } = keyEvent("Tab");
    const [row] = prepareEntityRows([connectorRow()], { mode: "pending", lookupHostSourceId: "wd-1" });
    const { deps: d, handleSuggestionRun, pinEntity, setQuery } = deps(row, () => true);

    handlePaletteKeyDown(event, d);

    expect(pinEntity).not.toHaveBeenCalled();
    expect(handleSuggestionRun).not.toHaveBeenCalled();
    expect(setQuery).not.toHaveBeenCalled();
    expect(preventDefault).toHaveBeenCalled();
  });

  it("does nothing on a one-Enter row it cannot pin (another source's row)", () => {
    const { event } = keyEvent("Tab");
    const row = oneEnterRow("some-other-source");
    const { deps: d, handleSuggestionRun, pinEntity, setQuery } = deps(row, () => true);

    handlePaletteKeyDown(event, d);

    expect(pinEntity).not.toHaveBeenCalled();
    expect(handleSuggestionRun).not.toHaveBeenCalled();
    expect(setQuery).not.toHaveBeenCalled();
  });

  it("pins any connector's row by its own lookup, not only the Wikidata id scheme", () => {
    const { event } = keyEvent("Tab");
    const [row] = prepareEntityRows([connectorRow("imported-lookup:n1", { id: "n1", label: "Ada" })], {
      mode: "run",
      lookupHostSourceId: "wd-1",
    });
    const { deps: d, pinEntity } = deps(row, () => true);

    handlePaletteKeyDown(event, d);

    expect(pinEntity).toHaveBeenCalledWith(row);
  });

  it("pins a grammar-state entity row instead of replacing the phrase with its label", () => {
    // `find hum` + Tab used to `setQuery("human")`, dropping the verb.
    const { event } = keyEvent("Tab");
    const [row] = prepareEntityRows([connectorRow()], { mode: "pin", lookupHostSourceId: "wd-1" });
    const { deps: d, pinEntity, setQuery } = deps(row, () => true);

    handlePaletteKeyDown(event, d);

    expect(pinEntity).toHaveBeenCalledWith(row);
    expect(setQuery).not.toHaveBeenCalled();
  });
});

describe("Enter and Tab never lose what was typed", () => {
  it("Enter on a starter leaves typed text alone; on an empty field it puts the starter in", () => {
    const { deps: d, handleSuggestionRun } = deps(candidate("template-find"), () => true, true);
    handlePaletteKeyDown(enterEvent().event, { ...d, composerState: { ...d.composerState, value: "what is this" } });
    expect(handleSuggestionRun).not.toHaveBeenCalled();
    handlePaletteKeyDown(enterEvent().event, { ...d, composerState: { ...d.composerState, value: "" } });
    expect(handleSuggestionRun).toHaveBeenCalledTimes(1);
  });

  it.each(["action:undo", "ask:plan", "vault-note:a.md", "local-answer", "scene-node:a"])("Tab on %s writes nothing", (id) => {
    const { deps: d, setQuery } = deps(candidate(id), () => true);
    handlePaletteKeyDown(keyEvent("Tab").event, d);
    expect(setQuery).not.toHaveBeenCalled();
  });
});
