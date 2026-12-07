import { beforeEach, describe, expect, it } from "vitest";

import { groupHideCommand, isGroupTargetHidden } from "./groupEffects";
import { foldedKinds, foldGroupingKind, groupFoldQueryId, isGroupFolded, openFoldedMembers, unfoldKinds } from "./groupFold";
import { handleGroupingCommand } from "./groupingCommands";

import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";

const LINE = "grouping:cad";
const queries = () => useNamedQueryStore.getState().queries;
const fold = () => queries().find((query) => query.id === groupFoldQueryId(LINE));

beforeEach(() => useNamedQueryStore.getState().clear());

describe("folding a Grouping's leaf kind (a big CAD model opens as its assemblies)", () => {
  it("is one user hide query over every node of the kind, under its Grouping line", () => {
    foldGroupingKind(LINE, "Part");

    expect(fold()).toMatchObject({
      origin: "user",
      action: "hide",
      target: "nodes",
      enabled: true,
      parentId: LINE,
      producer: { kind: "pipeline", source: { kind: "byKind", nodeKind: "Part" }, effectors: [] },
    });
  });

  it("opening a Group leaves its members out of the fold, and opening it again changes nothing", () => {
    foldGroupingKind(LINE, "Part");
    openFoldedMembers(LINE, ["p2", "p1", "g1"]);
    const once = fold();
    openFoldedMembers(LINE, ["p1", "g1"]);

    expect(fold()).toBe(once);
    expect(fold()!.producer).toMatchObject({
      source: {
        kind: "and",
        sources: [
          { kind: "byKind", nodeKind: "Part" },
          { kind: "not", source: { kind: "byId", ids: ["g1", "p1", "p2"] } },
        ],
      },
    });
  });

  it("a Group is folded until every member is open, and not at all once the fold is off", () => {
    foldGroupingKind(LINE, "Part");
    expect(isGroupFolded(queries(), LINE, ["p1", "p2"])).toBe(true);

    openFoldedMembers(LINE, ["p1"]);
    expect(isGroupFolded(queries(), LINE, ["p1", "p2"])).toBe(true);

    openFoldedMembers(LINE, ["p2"]);
    expect(isGroupFolded(queries(), LINE, ["p1", "p2"])).toBe(false);

    useNamedQueryStore.getState().setEnabled(groupFoldQueryId(LINE), false);
    expect(isGroupFolded(queries(), LINE, ["p3"])).toBe(false);
  });

  it("a Group's Show opens it: its tools see it hidden while folded, and Show unfolds it", () => {
    foldGroupingKind(LINE, "Part");
    const group = { groupingQueryId: LINE, groupId: "g1", name: "Crank", memberIds: ["g1", "p1"], structural: true };
    expect(isGroupTargetHidden(queries(), group)).toBe(true);

    handleGroupingCommand(groupHideCommand(group, false));

    expect(isGroupTargetHidden(queries(), group)).toBe(false);
    expect(queries().some((query) => query.id.startsWith("group-hide:"))).toBe(false);
  });

  it("names the kinds it folds while on, and showing a kind switches its fold off (kept, so it can come back)", () => {
    foldGroupingKind(LINE, "Part");
    expect([...foldedKinds(queries())]).toEqual(["Part"]);

    unfoldKinds(["Document"]);
    expect([...foldedKinds(queries())]).toEqual(["Part"]);

    unfoldKinds(["Part"]);
    expect(foldedKinds(queries()).size).toBe(0);
    expect(fold()).toMatchObject({ enabled: false });
  });
});
