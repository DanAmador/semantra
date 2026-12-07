import { describe, expect, it } from "vitest";

import {
  COMMUNITIES_KEY,
  groupingKeyChoices,
  groupingKeyWord,
  sameKey,
} from "./groupingKeyLabels";
import {
  filterKeyChoices,
  keyMenuChoices,
  keyMenuRows,
  keyMenuUpFront,
  rankGroupingKeys,
  topGroupingKeys,
} from "./groupingKeyRanking";

import type { GroupingKey, GroupingKeyVocabulary } from "@/entities/query/model/grouping";

const folder: GroupingKey = { kind: "folder" };
const field = (name: string): GroupingKey => ({ kind: "field", field: name });
const kind = field("kind");

/** The owner's vault, in the vocabulary's own order: a folder, Kind and the fields a note carries. */
const VAULT: GroupingKeyVocabulary = {
  fields: [
    { field: "group", distinct: 30, covered: 600 },
    { field: "project", distinct: 9, covered: 380 },
    { field: "status", distinct: 4, covered: 410 },
    { field: "kind", distinct: 3, covered: 900 },
    { field: "priority", distinct: 5, covered: 120 },
  ],
  relations: [{ relation: "links to", count: 500, containment: false }],
  folder: { pathField: "path", folderCount: 40 },
  algorithms: ["louvain", "components", "k-core"],
};

describe("the top keys: Folder, Kind, then the field whose split reads best", () => {
  it("ranks Folder, Kind, then the readable field that covers the most nodes", () => {
    expect(topGroupingKeys(VAULT)).toEqual([folder, kind, field("status")]);
  });

  it("only counts a field that splits into 2 to 12 groups", () => {
    const vocabulary: GroupingKeyVocabulary = {
      ...VAULT,
      fields: [
        { field: "created", distinct: 300, covered: 900 },
        { field: "flag", distinct: 1, covered: 900 },
        { field: "twelve", distinct: 12, covered: 200 },
        { field: "thirteen", distinct: 13, covered: 800 },
        { field: "two", distinct: 2, covered: 100 },
      ],
    };
    expect(rankGroupingKeys(vocabulary)).toEqual([folder, field("twelve"), field("two")]);
  });

  it("breaks a tie in coverage by the smaller split, then by the vocabulary's order", () => {
    const vocabulary: GroupingKeyVocabulary = {
      ...VAULT,
      fields: [
        { field: "a", distinct: 8, covered: 100 },
        { field: "b", distinct: 4, covered: 100 },
        { field: "c", distinct: 4, covered: 100 },
      ],
    };
    expect(rankGroupingKeys(vocabulary)).toEqual([folder, field("b"), field("c"), field("a")]);
  });

  it("leaves Folder out when the nodes carry no path, and fills the three with the next best fields", () => {
    const vocabulary: GroupingKeyVocabulary = { ...VAULT, folder: null };
    expect(topGroupingKeys(vocabulary)).toEqual([kind, field("status"), field("project")]);
  });

  it("keeps Kind in whatever its split, as Folder is, and never lists it twice", () => {
    const vocabulary: GroupingKeyVocabulary = { ...VAULT, fields: [{ field: "kind", distinct: 40, covered: 900 }] };
    expect(rankGroupingKeys(vocabulary)).toEqual([folder, kind]);
  });

  it("is short when the data offers fewer than three, and empty with nothing to group by", () => {
    expect(topGroupingKeys({ ...VAULT, folder: null, fields: [] })).toEqual([]);
    expect(topGroupingKeys(undefined)).toEqual([folder]);
  });

  it("skips a key the Grouping already uses at another level, and takes the next in rank", () => {
    expect(topGroupingKeys(VAULT, [folder])).toEqual([kind, field("status"), field("project")]);
  });

  it("never offers a key the vocabulary does not list", () => {
    const offered = groupingKeyChoices(VAULT).map((choice) => choice.key);
    for (const key of rankGroupingKeys(VAULT)) expect(offered.some((other) => sameKey(other, key))).toBe(true);
  });
});

describe("the menu's choices", () => {
  const spec = (...keys: GroupingKey[]) => ({ keys });

  it("lists every key the vocabulary offers, Louvain as Communities with its same key", () => {
    const choices = keyMenuChoices(spec(folder), 0, VAULT);
    expect(choices.map((choice) => choice.label)).toEqual([
      "Folder",
      "Group",
      "Project",
      "Status",
      "Kind",
      "Priority",
      "Communities",
      "Components",
      "K-core",
      "Links to",
      "Query lines",
    ]);
    const communities = choices.find((choice) => choice.label === "Communities");
    expect(communities?.key).toEqual({ kind: "algorithm", algorithm: "louvain" });
    expect(communities?.key).toEqual(COMMUNITIES_KEY);
  });

  it("leaves out a key another level of the Grouping already uses", () => {
    const choices = keyMenuChoices(spec(folder, kind), 1, VAULT);
    expect(choices.some((choice) => sameKey(choice.key, folder))).toBe(false);
    expect(choices.some((choice) => sameKey(choice.key, kind))).toBe(true);
  });

  it("does not collide with a Graphify community field: two keys, two names, two hints", () => {
    const graphify: GroupingKeyVocabulary = {
      ...VAULT,
      fields: [{ field: "community", distinct: 73, covered: 392 }],
    };
    const choices = keyMenuChoices(spec(), 0, graphify);
    const named = choices.find((choice) => choice.key.kind === "field" && choice.key.field === "community");
    const algorithm = choices.find((choice) => choice.key.kind === "algorithm" && choice.key.algorithm === "louvain");
    expect(named?.label).toBe("Community");
    expect(algorithm?.label).toBe("Communities");
    expect(named?.hint).not.toBe(algorithm?.hint);
    // Each hint says which it is: the file's own field, and the Groups found from the links.
    expect(named?.hint).toBe("the file's own community field");
    expect(algorithm?.hint).toBe("groups found from the links, not the file's community field");
    expect(sameKey(named!.key, algorithm!.key)).toBe(false);
    // The line reads the algorithm as communities (the stored key is still louvain), and the field as community.
    expect(groupingKeyWord(algorithm!.key)).toBe("communities");
    expect(groupingKeyWord(named!.key)).toBe("community");
    expect(algorithm!.key).toEqual({ kind: "algorithm", algorithm: "louvain" });
    // Where the file has no such field the hint need not say what it is not.
    const plain = keyMenuChoices(spec(), 0, VAULT).find((choice) => choice.key.kind === "algorithm" && choice.key.algorithm === "louvain");
    expect(plain?.hint).toBe("groups found from the links");
  });
});

describe("what the menu shows up front", () => {
  const choices = keyMenuChoices({ keys: [folder] }, 0, VAULT);
  const upFront = (current?: GroupingKey) =>
    keyMenuUpFront({ keys: current ? [current] : [] }, 0, VAULT);

  it("is the top 3 and Communities, with the count of the rest", () => {
    const { rows, hiddenCount } = keyMenuRows(choices, { upFront: upFront(), expanded: false, query: "" });
    expect(rows.map((row) => row.label)).toEqual(["Folder", "Kind", "Status", "Communities"]);
    expect(hiddenCount).toBe(choices.length - 4);
  });

  it("adds the current key after them, checked by the caller, when the cut would hide it", () => {
    const { rows, hiddenCount } = keyMenuRows(choices, { upFront: upFront(field("priority")), expanded: false, query: "" });
    expect(rows.map((row) => row.label)).toEqual(["Folder", "Kind", "Status", "Communities", "Priority"]);
    expect(hiddenCount).toBe(choices.length - 5);
  });

  it("shows the current key once when it is one of the four", () => {
    const { rows } = keyMenuRows(choices, { upFront: upFront(COMMUNITIES_KEY), expanded: false, query: "" });
    expect(rows.map((row) => row.label)).toEqual(["Folder", "Kind", "Status", "Communities"]);
  });

  it("keeps the four where they are once expanded, and adds every other key after them in the engine's order", () => {
    const { rows, hiddenCount } = keyMenuRows(choices, { upFront: upFront(), expanded: true, query: "" });
    expect(rows.map((row) => row.label)).toEqual([
      "Folder",
      "Kind",
      "Status",
      "Communities",
      "Group",
      "Project",
      "Priority",
      "Components",
      "K-core",
      "Links to",
      "Query lines",
    ]);
    expect(rows).toHaveLength(choices.length);
    expect(hiddenCount).toBe(0);
  });

  it("lets a search reach every key, whether or not the menu is expanded", () => {
    const { rows, hiddenCount } = keyMenuRows(choices, { upFront: upFront(), expanded: false, query: "sta" });
    expect(rows.map((row) => row.label)).toEqual(["Status"]);
    expect(hiddenCount).toBe(0);
  });
});

describe("searching the keys", () => {
  const choices = keyMenuChoices({ keys: [folder] }, 0, VAULT);
  const labels = (query: string) => filterKeyChoices(choices, query).map((choice) => choice.label);

  it("returns every key for an empty or blank search", () => {
    expect(filterKeyChoices(choices, "")).toEqual(choices);
    expect(filterKeyChoices(choices, "   ")).toEqual(choices);
  });

  it("matches part of a label, whatever its case", () => {
    expect(labels("sta")).toEqual(["Status"]);
    expect(labels("STA")).toEqual(["Status"]);
    expect(labels("k-c")).toEqual(["K-core"]);
  });

  it("matches part of a hint too, after the keys whose label matches", () => {
    // "Links to" is named for it; the Communities and Components hints only say it.
    expect(labels("links")).toEqual(["Links to", "Communities", "Components"]);
  });

  it("puts a label that starts with the search before one that only contains it", () => {
    expect(labels("co")).toEqual(["Communities", "Components", "K-core"]);
  });

  it("needs every word of the search to match", () => {
    expect(labels("status field")).toEqual(["Status"]);
    expect(labels("status nope")).toEqual([]);
  });

  it("finds Communities by its name, and still by louvain, the word lines read before and the grammar still takes", () => {
    expect(labels("commun")).toEqual(["Communities"]);
    expect(labels("louvain")).toEqual(["Communities"]);
    expect(labels("cluster")).toEqual(["Communities"]);
  });

  it("returns nothing for a search no key matches", () => {
    expect(labels("zzz")).toEqual([]);
  });
});

describe("the menu's copy", () => {
  it("uses no em dashes and never says canvas", () => {
    for (const choice of keyMenuChoices({ keys: [] }, 0, VAULT)) {
      expect(`${choice.label} ${choice.hint}`).not.toMatch(/—|canvas/i);
    }
  });
});
