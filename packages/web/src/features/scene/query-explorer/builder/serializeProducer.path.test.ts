import { describe, expect, it } from "vitest";

import { producerFromCommands } from "./producerFromCommand";
import { serializeProducer, type GroupNameFor, type HandleForResultId } from "./serializeProducer";

import type { CommandGroup, QueryTextContext } from "@/entities/query/command/text";
import { parseCommandText } from "@/entities/query/command/text";
import {
  byId,
  byKind,
  byQueryResult,
  inGroup,
  neighbors,
  pathThrough,
  type Source,
} from "@/entities/query/model/derivedQuery";
import type { NamedQuery, Producer } from "@/entities/query/model/namedQuery";
import { consoleLineText } from "@/features/scene/query-explorer/builder/consoleLineText";

/**
 * #238: `path` is a typed verb that round-trips through the command palette. Every form goes text to
 * Source to the same text, through the parser the palette and the composer use and the printer
 * the query lines use.
 */

const group = (groupId: string, name: string, namePath: string, parentName?: string): CommandGroup => ({
  groupingQueryId: "q-folder",
  groupId,
  name,
  namePath,
  memberIds: [],
  structural: true,
  ...(parentName ? { parentName } : {}),
});

const FOLDER_GROUPS: CommandGroup[] = [
  group("g-src", "src", "src"),
  group("g-src-utils", "utils", "src/utils", "src"),
  group("g-src-services", "services", "src/services", "src"),
  group("g-lib", "lib", "lib"),
  group("g-lib-utils", "utils", "lib/utils", "lib"),
  group("g-top", "top level", "top level"),
];

const HANDLES = [
  { handle: "by-folder", id: "q-folder", resultId: "named:q-folder" },
  { handle: "ada", id: "q-ada", resultId: "named:q-ada" },
];

const context: QueryTextContext = {
  knownKinds: ["Person", "Document"],
  knownEdgeTypes: ["contains", "part_of", "mentions"],
  entities: [
    { id: "n1", label: "Ada Lovelace", type: "Person" },
    { id: "n2", label: "Analytical Engine", type: "Document" },
    { id: "n3", label: "Charles Babbage", type: "Person" },
  ],
  selectedNodeIds: [],
  selectedEdgeKeys: [],
  namedQueries: HANDLES,
  groupsOfLine: (lineId) => (lineId === "q-folder" ? FOLDER_GROUPS : undefined),
};

const handleFor: HandleForResultId = (resultId) => HANDLES.find((h) => h.resultId === resultId)?.handle;

const groupNameFor: GroupNameFor = (lineId, groupId) =>
  lineId === "q-folder" ? FOLDER_GROUPS.find((g) => g.groupId === groupId)?.namePath : undefined;

const parsed = (text: string) => {
  const [candidate] = parseCommandText(text, context);
  if (!candidate) throw new Error(`"${text}" parsed as nothing`);
  return candidate;
};

const producerOf = (text: string): Producer => {
  const candidate = parsed(text);
  expect(candidate.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  const producer = producerFromCommands(candidate.commands);
  if (!producer) throw new Error(`"${text}" made no producer`);
  return producer;
};

const sourceOf = (text: string): Source => {
  const producer = producerOf(text);
  if (producer.kind !== "pipeline") throw new Error("expected a pipeline");
  return producer.source;
};

const print = (producer: Producer): string => serializeProducer(producer, handleFor, groupNameFor);

const roundTrips = (text: string) => expect(print(producerOf(text))).toBe(text);

describe("path round-trips through the command palette (#238)", () => {
  it.each([
    "path entity:n1 to entity:n2",
    "path kind:Person to kind:Document",
    "path entity:n1 via kind:Person to entity:n2",
    "path entity:n1 via entity:n3 via kind:Document to entity:n2",
    "path entity:n1 to entity:n2 avoiding contains",
    "path entity:n1 to entity:n2 avoiding contains, part_of",
    "path entity:n1 to entity:n2 within 1 hop",
    "path entity:n1 to entity:n2 within 3 hops",
    "path entity:n1 to entity:n2 all routes",
    "path among kind:Person",
    "path among @by-folder/\"src\"",
    "path among kind:Person avoiding contains within 2 hops all routes",
    "path @by-folder/\"src/utils\" to @by-folder/\"lib\"",
    "path @ada to (entity:n2 or entity:n3)",
    "path entity:n1 to entity:n2 +1 neighbor",
    "path entity:n1 to entity:n2 +2 neighbors out",
    "path entity:n1 to entity:n2 not kind:Person",
    "path entity:n1 via @ada to @by-folder/\"src/services\" avoiding contains, part_of within 4 hops all routes +1 neighbor",
  ])("%s", (text) => roundTrips(text));

  it("reads each form into the path Source it names", () => {
    expect(sourceOf("path entity:n1 via kind:Person to entity:n2 avoiding contains, part_of within 3 hops all routes")).toEqual(
      pathThrough([byId(["n1"]), byKind("Person"), byId(["n2"])], ["contains", "part_of"], { maxHops: 3, routes: "all" })
    );
    expect(sourceOf("path among @by-folder/\"src\"")).toEqual(pathThrough([inGroup("q-folder", "g-src")]));
    expect(sourceOf("path @ada to (entity:n2 or entity:n3)")).toEqual(
      pathThrough([byQueryResult("named:q-ada"), byId(["n2", "n3"])])
    );
  });

  it("folds effectors after the path over the route", () => {
    const producer = producerOf("path entity:n1 to entity:n2 +1 neighbor");
    expect(producer).toEqual({
      kind: "pipeline",
      source: pathThrough([byId(["n1"]), byId(["n2"])]),
      effectors: [neighbors(1, "both")],
    });
  });

  it("reads → as to", () => {
    expect(sourceOf("path entity:n1 → entity:n2")).toEqual(sourceOf("path entity:n1 to entity:n2"));
    expect(print(producerOf("path entity:n1 → entity:n2"))).toBe("path entity:n1 to entity:n2");
  });

  it("reads an entity pill as the node it names", () => {
    expect(sourceOf("path Ada Lovelace (n1) to Analytical Engine (n2)")).toEqual(
      pathThrough([byId(["n1"]), byId(["n2"])])
    );
  });

  it("splits on the `to` that leaves both stops resolvable", () => {
    const withTo: QueryTextContext = {
      ...context,
      entities: [...context.entities, { id: "n4", label: "Back to Basics", type: "Document" }],
    };
    const [candidate] = parseCommandText("path Ada Lovelace (n1) to Back to Basics (n4)", withTo);
    expect(producerFromCommands(candidate!.commands)).toMatchObject({
      source: pathThrough([byId(["n1"]), byId(["n4"])]),
    });
  });

  it("runs as a highlight unless an action leads it, and the query line keeps the action", () => {
    const highlight = parsed("path entity:n1 to entity:n2");
    expect(highlight.commands[0]).toMatchObject({ kind: "applyEffect", action: "highlight" });
    const hide = parsed("hide path entity:n1 to entity:n2");
    expect(hide.commands[0]).toMatchObject({ kind: "applyEffect", action: "hide" });
    const query = {
      id: "q",
      handle: "q",
      action: "hide",
      producer: producerFromCommands(hide.commands)!,
    } as NamedQuery;
    expect(consoleLineText(query, handleFor, groupNameFor)).toBe("hide path entity:n1 to entity:n2");
  });

  it("acts unpicked only when every stop was named outright", () => {
    expect(parsed("path entity:n1 to kind:Document").resolution).toBe("explicit");
    expect(parsed("path Ada Lovelace to Analytical Engine").resolution).toBe("exact");
  });

  it("never says path effectors are not executable", () => {
    for (const text of ["path entity:n1 to entity:n2", "highlight kind:Person path"]) {
      for (const candidate of parseCommandText(text, context)) {
        expect(candidate.diagnostics.map((d) => d.message).join(" ")).not.toMatch(/not executable/i);
      }
    }
  });
});

describe("Group stops (#232, #238)", () => {
  it("stores the Group's id, resolved from its full name path", () => {
    expect(sourceOf("path @by-folder/\"src/utils\" to @by-folder/\"lib/utils\"")).toEqual(
      pathThrough([inGroup("q-folder", "g-src-utils"), inGroup("q-folder", "g-lib-utils")])
    );
  });

  it("takes a Group's own name when only one Group has it, and prints its full name path", () => {
    expect(print(producerOf("path among @by-folder/\"services\""))).toBe("path among @by-folder/\"src/services\"");
  });

  it("asks which Group an ambiguous name means, as entity pills do", () => {
    const candidates = parseCommandText("path among @by-folder/\"utils\"", context);
    const main = candidates.find((c) => c.program.sourceText === "path among @by-folder/\"utils\"");
    expect(main?.disabled).toBe(true);
    expect(main?.diagnostics.some((d) => d.severity === "error" && /utils/.test(d.message))).toBe(true);
    const choices = candidates.filter((c) => !c.disabled).map((c) => c.program.sourceText);
    expect(choices).toEqual(
      expect.arrayContaining(["path among @by-folder/\"src/utils\"", "path among @by-folder/\"lib/utils\""])
    );
  });

  it("refuses a Group name nothing has", () => {
    const candidate = parsed("path among @by-folder/\"nowhere\"");
    expect(candidate.disabled).toBe(true);
    expect(candidate.diagnostics.some((d) => d.severity === "error" && /nowhere/.test(d.message))).toBe(true);
  });

  it("refuses a Grouping handle nothing has", () => {
    expect(parsed("path among @by-colour/\"red\"").disabled).toBe(true);
  });

  it("prints a gone Group by its id, which reads back to the same empty stop", () => {
    const gone: Producer = {
      kind: "pipeline",
      source: pathThrough([inGroup("q-folder", "g-gone"), byId(["n1"])]),
      effectors: [],
    };
    const text = print(gone);
    expect(text).toBe("path @by-folder/id:\"g-gone\" to entity:n1");
    expect(producerOf(text)).toEqual(gone);
  });

  it("reads the Groups of the active Grouping when no line lookup is given", () => {
    const { groupsOfLine: _omit, ...withoutLookup } = context;
    const [candidate] = parseCommandText("path among @by-folder/\"lib\"", { ...withoutLookup, groups: FOLDER_GROUPS });
    expect(producerFromCommands(candidate!.commands)).toMatchObject({
      source: pathThrough([inGroup("q-folder", "g-lib")]),
    });
  });
});
