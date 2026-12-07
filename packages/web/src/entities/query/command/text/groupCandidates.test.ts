import { describe, expect, it } from "vitest";

import { groupCandidates, printGroupText, readGroupText } from "./groupCandidates";
import type { CommandGroup, QueryTextContext } from "./queryTextTypes";
import { actsUnpicked } from "./sourceResolution";

import { parseCommandText } from "./index";

import { groupHideCommand, groupHighlightCommand } from "@/entities/query/command/groupEffects";

// #124: `hide`, `show` and `highlight` name a Group of the active Grouping, and run the command
// the Group menu and the legend's eye run for it.

const LINE = "grouping:folder";
const group = (groupId: string, name: string, memberIds: string[], extra: Partial<CommandGroup> = {}): CommandGroup => ({
  groupingQueryId: LINE,
  groupId,
  name,
  memberIds,
  structural: true,
  ...extra,
});

const SRC = group("folder:src", "src", ["m", "s1", "s2", "u1", "l1"]);
const SERVICES = group("folder:src|folder:src/services", "services", ["s1", "s2"], { parentName: "src" });
const UTILS = group("folder:src|folder:src/utils", "utils", ["u1"], { parentName: "src" });
const LIB = group("folder:src|folder:src/lib", "lib", ["l1"], { parentName: "src" });
const LIB_UTILS = group("folder:src|folder:src/lib|folder:src/lib/utils", "utils", ["l1"], { parentName: "lib" });
const TOP = group("folder:", "top level", ["readme"]);
const AUTH = group("field:community=1", "Auth", ["s1", "u1"], { structural: false });

const context = (groups: readonly CommandGroup[] | undefined, overrides: Partial<QueryTextContext> = {}): QueryTextContext => ({
  knownKinds: ["code", "document"],
  entities: [
    { id: "s1", label: "auth.ts", type: "code" },
    { id: "s2", label: "services.ts", type: "code" },
  ],
  dataSources: [],
  selectedNodeIds: [],
  selectedEdgeKeys: [],
  ...(groups ? { groups } : {}),
  ...overrides,
});

const GROUPS = [SRC, SERVICES, UTILS, LIB, LIB_UTILS, TOP, AUTH];

describe("reading a Group verb", () => {
  it.each([
    ["hide services", { verb: "hide", name: "services", explicit: false }],
    ["Highlight services", { verb: "highlight", name: "services", explicit: false }],
    ["unhide services", { verb: "show", name: "services", explicit: false }],
    ["hide group:services", { verb: "hide", name: "services", explicit: true }],
    ['hide group:"top level"', { verb: "hide", name: "top level", explicit: true }],
    ["hide group:", { verb: "hide", name: "", explicit: true }],
    ["hide group:utils (in lib)", { verb: "hide", name: "utils", parent: "lib", explicit: true }],
  ])("%s", (text, expected) => {
    expect(readGroupText(text)).toEqual(expected);
  });

  it("is not a Group verb otherwise", () => {
    expect(readGroupText("dim services")).toBeNull();
    expect(readGroupText("hideous")).toBeNull();
    expect(readGroupText("group by folder")).toBeNull();
  });

  it("prints what it reads back: a row's label is its own text", () => {
    for (const [target, repeated] of [[SERVICES, false], [TOP, false], [LIB_UTILS, true]] as const) {
      const printed = printGroupText("hide", target, repeated);
      const rows = groupCandidates(printed, context(GROUPS));
      expect(rows[0]?.label).toBe(printed);
      expect(rows[0]?.commands).toEqual([groupHideCommand(target, true)]);
      expect(actsUnpicked(rows[0]!)).toBe(true);
    }
    expect(printGroupText("hide", TOP, false)).toBe('hide group:"top level"');
    expect(printGroupText("hide", LIB_UTILS, true)).toBe("hide group:utils (in lib)");
  });
});

describe("resolving against the active Groups", () => {
  it("a whole Group name after hide runs the Group's hide, unpicked", () => {
    const [row] = groupCandidates("hide services", context(GROUPS));
    expect(row).toMatchObject({ label: "hide group:services", disabled: false, resolution: "exact" });
    expect(row!.commands).toEqual([groupHideCommand(SERVICES, true)]);
    expect(row!.hint).toBe("Hide the 2 nodes in services");
  });

  it("show hides no more, and highlight highlights the members", () => {
    expect(groupCandidates("show services", context(GROUPS))[0]!.commands).toEqual([groupHideCommand(SERVICES, false)]);
    expect(groupCandidates("reveal services", context(GROUPS))[0]!.commands).toEqual([groupHideCommand(SERVICES, false)]);
    const [highlight] = groupCandidates("highlight services", context(GROUPS));
    expect(highlight!.label).toBe("highlight group:services");
    expect(highlight!.commands).toEqual([groupHighlightCommand(SERVICES)]);
  });

  it("hides a category Group's nodes like any Group's, and says so", () => {
    const [row] = groupCandidates("hide auth", context(GROUPS));
    expect(row!.commands).toEqual([groupHideCommand(AUTH, true)]);
    expect(row!.commands[0]).toMatchObject({ kind: "setMembersEffect", effect: "hide", on: true });
    expect(row!.hint).toBe("Hide the 2 nodes in Auth");
    const [show] = groupCandidates("show auth", context(GROUPS));
    expect(show!.commands[0]).toMatchObject({ kind: "setMembersEffect", effect: "hide", on: false });
    expect(show!.hint).toBe("Show the 2 nodes in Auth again");
  });

  it("offers the Groups a partial name starts, as completions that act only once picked", () => {
    const rows = groupCandidates("hide serv", context(GROUPS));
    expect(rows.map((row) => row.label)).toEqual(["hide group:services"]);
    expect(actsUnpicked(rows[0]!)).toBe(false);
  });

  it("lists the Groups for `group:`, largest first", () => {
    const rows = groupCandidates("hide group:", context(GROUPS));
    expect(rows[0]!.label).toBe("hide group:src");
    expect(rows.map((row) => row.label)).toContain('hide group:"top level"');
    expect(rows.every((row) => !actsUnpicked(row))).toBe(true);
  });

  it("tells Groups that share a name apart by their parent, and waits for a pick", () => {
    const rows = groupCandidates("hide utils", context(GROUPS));
    expect(rows.map((row) => row.label)).toEqual(["hide group:utils (in src)", "hide group:utils (in lib)"]);
    expect(rows.every((row) => !actsUnpicked(row))).toBe(true);
    const [picked] = groupCandidates("hide group:utils (in lib)", context(GROUPS));
    expect(picked!.commands).toEqual([groupHideCommand(LIB_UTILS, true)]);
    expect(actsUnpicked(picked!)).toBe(true);
  });

  it("a bare name no Group has, or no Grouping at all, adds no Group rows", () => {
    expect(groupCandidates("hide nothing like it", context(GROUPS))).toEqual([]);
    expect(groupCandidates("hide services", context(undefined))).toEqual([]);
    expect(groupCandidates("hide s", context(GROUPS))).toEqual([]);
  });
});

describe("an unknown Group", () => {
  it("named outright, is one disabled row saying so in plain words", () => {
    const rows = groupCandidates("hide group:nope", context(GROUPS));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ disabled: true, commands: [] });
    expect(rows[0]!.diagnostics[0]!.message).toBe('No Group is named "nope". Type hide group: to see the Groups.');
    expect(rows[0]!.hint).toBe('Can\'t run yet. No Group is named "nope". Type hide group: to see the Groups.');
  });

  it("with nothing grouped, says to group first", () => {
    const rows = groupCandidates("highlight group:services", context(undefined));
    expect(rows[0]!.disabled).toBe(true);
    expect(rows[0]!.diagnostics[0]!.message).toBe(
      "Nothing is grouped yet, so there is no Group to highlight. Try group by folder."
    );
  });
});

describe("parseCommandText with Groups", () => {
  it("`group:` is read by the Group rows alone", () => {
    const rows = parseCommandText("hide group:services", context(GROUPS));
    expect(rows.map((row) => row.label)).toEqual(["hide group:services"]);
    expect(parseCommandText("hide group:nope", context(GROUPS)).map((row) => row.disabled)).toEqual([true]);
  });

  it("a bare Group name leads the lens rows it rides with", () => {
    const rows = parseCommandText("hide services", context(GROUPS));
    expect(rows[0]!.label).toBe("hide group:services");
    // The entity guess (services.ts) is still offered.
    expect(rows.length).toBeGreaterThan(1);
  });

  it("without Groups, the text parses as it always did", () => {
    const withGroups = parseCommandText("hide code", context(GROUPS)).map((row) => row.label);
    const without = parseCommandText("hide code", context(undefined)).map((row) => row.label);
    expect(withGroups).toEqual(without);
  });
});
