// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";

import { lensArrowId, lensFoldId } from "./lensModel";
import { LENS_QUERY_CONTEXT, lensQueryPlan, lensQueryText, queryFromLens } from "./lensQuery";
import { useLensStore } from "./lensStore";

import type { TraversalCommand } from "@/entities/query/command/queryCommand";
import { parseCommandText } from "@/entities/query/command/text/parseCommandText";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useCommandPaletteStore } from "@/features/command-palette/commandPaletteStore";

const ENGINE = "imported-engine";
const SCENE_NAMES = { kind: (_sourceId: string, key: string) => key };
type ApplyEffect = Extract<TraversalCommand, { kind: "applyEffect" }>;

const relation = (name: string, from: string, to: string, toSourceId = ENGINE) =>
  ({
    sourceId: ENGINE,
    type: "relation",
    key: lensArrowId(name, { sourceId: ENGINE, key: from }, { sourceId: toSourceId, key: to }),
  }) as const;

/** The source the first runnable candidate for `line` would light, as the command palette would run it. */
const parsedSource = (line: string) => {
  const candidate = parseCommandText(line, LENS_QUERY_CONTEXT).find((row) => !row.disabled && row.commands.length > 0);
  const command = candidate?.commands[0] as TraversalCommand | undefined;
  return command?.kind === "applyEffect" ? { action: command.action, source: command.source, label: command.label } : null;
};

describe("lensQueryText (#159)", () => {
  it("prints a kind as the grammar's kind filter", () => {
    const line = lensQueryText({ sourceId: ENGINE, type: "kind", key: "Part" }, SCENE_NAMES);
    expect(line).toBe("highlight kind:Part");
    expect(parsedSource(line!)).toEqual({
      action: "highlight",
      source: { kind: "byKind", nodeKind: "Part" },
      label: "highlight kind:Part",
    });
  });

  it("quotes a kind name with a space, so it reads back whole", () => {
    const line = lensQueryText({ sourceId: ENGINE, type: "kind", key: "Part group" }, SCENE_NAMES);
    expect(line).toBe('highlight kind:"Part group"');
    expect(parsedSource(line!)?.source).toEqual({ kind: "byKind", nodeKind: "Part group" });
  });

  it("prints a relation as the grammar's relation match between its two kinds", () => {
    const line = lensQueryText(relation("interference", "Part", "Part"), SCENE_NAMES);
    expect(line).toBe("highlight kind:Part -interference- kind:Part");
    expect(parsedSource(line!)?.source).toEqual({
      kind: "edgePattern",
      from: { kind: "byKind", nodeKind: "Part" },
      direction: "both",
      edgeType: "interference",
      to: { kind: "byKind", nodeKind: "Part" },
    });

    const contains = lensQueryText(relation("contains", "Part group", "Part"), SCENE_NAMES);
    expect(contains).toBe('highlight kind:"Part group" -contains- kind:Part');
    expect(parsedSource(contains!)?.source).toMatchObject({
      kind: "edgePattern",
      from: { kind: "byKind", nodeKind: "Part group" },
      edgeType: "contains",
    });
  });

  it("matches a relation whose name the arrow can't hold by the relation itself", () => {
    const line = lensQueryText(relation("subclass of", "human", "human"), SCENE_NAMES);
    expect(line).toBe('highlight kind:human and has:"subclass of"');
    const parsed = parsedSource(line!);
    expect(parsed?.source).toEqual({ kind: "byKind", nodeKind: "human" });
    const [command] = parseCommandText(line!, LENS_QUERY_CONTEXT).filter((row) => !row.disabled);
    expect((command?.commands[0] as ApplyEffect).effectors).toEqual([
      { kind: "and", source: { kind: "byEdge", edgeType: "subclass of", direction: "both" } },
    ]);
  });

  it("prints a folded loop as any link between the kind's nodes", () => {
    const line = lensQueryText(
      { sourceId: ENGINE, type: "relation", key: lensFoldId({ sourceId: ENGINE, key: "Part" }) },
      SCENE_NAMES,
    );
    expect(line).toBe("highlight kind:Part -- kind:Part");
    expect(parsedSource(line!)?.source).toMatchObject({ kind: "edgePattern", direction: "both" });
  });

  it("has no line for what the grammar can't name", () => {
    // Nodes with no kind.
    expect(lensQueryText({ sourceId: ENGINE, type: "kind", key: "" }, SCENE_NAMES)).toBeNull();
    // A kind with a quote in its name.
    expect(lensQueryText({ sourceId: ENGINE, type: "kind", key: 'the "big" one' }, SCENE_NAMES)).toBeNull();
    // A key that is not an arrow.
    expect(lensQueryText({ sourceId: ENGINE, type: "relation", key: "interference" }, SCENE_NAMES)).toBeNull();
  });
});

describe("queryFromLens (#159)", () => {
  beforeEach(() => {
    useNamedQueryStore.getState().clear();
    useCommandPaletteStore.getState().close();
    useLensStore.setState({ open: true, focus: null });
  });

  it("prefills the query line in the command palette and closes the dock with the Blueprint still up", async () => {
    useLensStore.getState().setFocus(relation("interference", "Part", "Part"));
    expect(await queryFromLens(relation("interference", "Part", "Part"))).toBe("added");

    expect(useCommandPaletteStore.getState()).toMatchObject({
      isOpen: true,
      query: "highlight kind:Part -interference- kind:Part",
    });
    expect(useLensStore.getState()).toMatchObject({ open: true, focus: null });
  });

  it("adds nothing, says so, and leaves the dock open when there is no line", async () => {
    const focus = { sourceId: ENGINE, type: "kind", key: "" } as const;
    useLensStore.getState().setFocus(focus);
    expect(await queryFromLens(focus)).toBe("no-line");
    expect(lensQueryPlan(focus)).toBeNull();
    expect(useCommandPaletteStore.getState().isOpen).toBe(false);
    expect(useLensStore.getState()).toMatchObject({ open: true, focus });
  });

  it("prefills sequentially for multiple presses", async () => {
    const focus1 = { sourceId: ENGINE, type: "kind", key: "Part" } as const;
    expect(await queryFromLens(focus1)).toBe("added");
    expect(useCommandPaletteStore.getState().query).toBe("highlight kind:Part");

    const focus2 = { sourceId: ENGINE, type: "kind", key: "Part group" } as const;
    expect(await queryFromLens(focus2)).toBe("added");
    expect(useCommandPaletteStore.getState().query).toBe("highlight kind:\"Part group\"");
  });
});
