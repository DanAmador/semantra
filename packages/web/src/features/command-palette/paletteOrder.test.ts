import { describe, expect, it } from "vitest";

import { actionRank, actionRows, type PaletteAction } from "./actionRows";
import { orderQuestion, orderTyped, readsAsQuestion } from "./paletteOrder";
import { sceneNodeRow } from "./sceneNodeRows";

import { actsUnpicked, type CommandCandidate } from "@/entities/query/command/text";
import { isAskRow } from "@/features/query-planner/askRow";

const action = (id: string, name: string, words: string[] = []): PaletteAction => ({ id, name, words, icon: () => null, run: () => undefined }) as unknown as PaletteAction;
const ACTIONS = [action("undo", "Undo", ["back"]), action("fit", "Fit the view", ["zoom to fit"]), action("panel-inspector", "Inspector", ["panel"])];
const note = (label: string) => sceneNodeRow({ id: label, label });
const outside = (label: string): CommandCandidate => ({
  ...note(label),
  id: `wikidata-search:${label}`,
  commands: [{ family: "remote", proposal: { plan: { sourceId: "wd-1", operation: { kind: "lookup", entity: { id: "Q1", label } } } } } as never],
});
const typed = (text: string, rows: CommandCandidate[]) => orderTyped(text, rows, actionRows(text, ACTIONS));

describe("typed text", () => {
  it("one letter finds an action, by its name or another word for it", () => {
    expect(actionRows("u", ACTIONS).map(({ row }) => row.label)).toEqual(["Undo"]);
    expect(actionRows("back", ACTIONS)[0]?.row.label).toBe("Undo");
    expect(actionRows("open inspector", ACTIONS)[0]?.row.label).toBe("Inspector");
    expect(actionRank(ACTIONS[1]!, "vi")).toBe(2);
  });

  it("an action stands over anything from outside, and Enter never brings the outside row in", () => {
    const rows = typed("undo", [outside("undo")]);
    expect(rows.map(({ label }) => label)).toEqual(["Undo", "undo"]);
    const [physics] = typed("physics", [outside("physics")]);
    expect(actsUnpicked(physics!)).toBe(false);
  });

  it("a note whose name fits better stands over the action, a worse one under it", () => {
    expect(typed("fit", [note("Fit")]).map(({ label }) => label)).toEqual(["Fit", "Fit the view"]);
    expect(typed("undo", [note("How to undo")]).map(({ label }) => label)).toEqual(["Undo", "How to undo"]);
  });

  it("another word for an action never stands over a note whose name matches", () => {
    const actions = [...ACTIONS, action("blueprint", "Blueprint", ["map"]), action("group", "Group on or off", ["folders"])];
    const order = (text: string, rows: CommandCandidate[]) => orderTyped(text, rows, actionRows(text, actions)).map(({ label }) => label);
    expect(order("back", [note("Backlog")])).toEqual(["Backlog", "Undo"]);
    expect(order("map", [note("Map of projects")])).toEqual(["Map of projects", "Blueprint"]);
    expect(order("folders", [note("My old folders")])).toEqual(["My old folders", "Group on or off"]);
    expect(order("back", [outside("Backlog")])).toEqual(["Undo", "Backlog"]);
  });

  it("an explicit `find` runs as typed", () => {
    const row = outside("physics");
    expect(typed("find physics", [row])[0]).toBe(row);
    expect(actsUnpicked(row)).toBe(true);
  });
});

describe("questions", () => {
  it("knows one by its mark or its first word", () => {
    for (const text of ["How is Lisbon connected to Kyoto", "which notes mention coffee houses", "anything about trams?"]) expect(readsAsQuestion(text)).toBe(true);
    for (const text of ["what", "who is", "Lisbon", "find who wrote this?", "path a to b"]) expect(readsAsQuestion(text)).toBe(false);
  });

  const entities = [{ id: "k", label: "Kyoto" }, { id: "l", label: "Lisbon" }];
  const question = "How is Lisbon connected to Kyoto?";
  const ask = (over: Partial<Parameters<typeof orderQuestion>[2]>, rows: CommandCandidate[] = [outside("Lisbon")], text = question) =>
    orderQuestion(text, rows, { ask: false, answer: null, entities, isActive: () => true, ...over });

  it("Ask is first and Enter asks; the notes it names follow; nothing from outside", () => {
    const rows = ask({ ask: true });
    expect(isAskRow(rows[0]!) && actsUnpicked(rows[0]!)).toBe(true);
    expect(rows.slice(1).map(({ label }) => label)).toEqual(["Lisbon", "Kyoto"].sort((a, b) => a.length - b.length));
    expect(rows.some(({ id }) => id.startsWith("wikidata-search:"))).toBe(false);
  });

  it("without Ask: the answer from this device, else the notes, else plainly none", () => {
    expect(ask({ answer: note("Path from Lisbon to Kyoto") })[0]?.label).toBe("Path from Lisbon to Kyoto");
    expect(ask({})[0]?.label).toBe("Kyoto");
    expect(ask({ entities: [] })).toMatchObject([{ label: `No matches for "${question}"`, disabled: true }]);
  });

  it("a note called exactly that still leads", () => {
    const title = "Where the wild things are";
    expect(ask({ ask: true }, [note(title)], title)[0]?.label).toBe(title);
  });
});
