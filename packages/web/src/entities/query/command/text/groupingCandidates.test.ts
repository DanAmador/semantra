import { describe, expect, it } from "vitest";

import { groupingCandidates } from "./groupingCandidates";
import { lowerCandidate, parseCommandText } from "./parseCommandText";
import type { CommandCandidate, QueryTextContext } from "./queryTextTypes";
import { actsUnpicked } from "./sourceResolution";
import { isCommandShaped } from "./structuralVerbs";

import { byKind } from "@/entities/query/model/derivedQuery";
import { GROUPING_ALGORITHMS, type GroupingKeyVocabulary } from "@/entities/query/model/grouping";

const VOCABULARY: GroupingKeyVocabulary = {
  fields: [
    { field: "community", distinct: 73, covered: 392 },
    { field: "kind", distinct: 4, covered: 393 },
  ],
  relations: [
    { relation: "contains", count: 98, containment: true },
    { relation: "method", count: 135, containment: true },
    { relation: "calls", count: 195, containment: false },
  ],
  folder: { pathField: "source_file", folderCount: 10 },
  algorithms: GROUPING_ALGORITHMS,
};

const CONTEXT: QueryTextContext = {
  knownKinds: ["code", "document"],
  entities: [],
  selectedNodeIds: [],
  selectedEdgeKeys: [],
  groupingKeys: VOCABULARY,
};

const rows = (text: string) => groupingCandidates(text, CONTEXT);
const labels = (candidates: CommandCandidate[]) => candidates.map((candidate) => candidate.label);
const runnable = (candidate: CommandCandidate) => !candidate.disabled && actsUnpicked(candidate);

describe("the group by palette row", () => {
  it("offers one runnable row for a fully typed Grouping, then a few ways to nest it", () => {
    const candidates = rows("group by folder");
    expect(candidates[0]).toMatchObject({
      label: "group by folder",
      resolution: "exact",
      disabled: false,
      commands: [{ family: "grouping", kind: "add", spec: { keys: [{ kind: "folder" }] } }],
    });
    expect(candidates[0]!.hint).toBe("Sorts nodes into Groups by folder (10 folders). Arranges and outlines them.");
    expect(labels(candidates.slice(1))).toEqual([
      "group by folder then community",
      "group by folder then kind",
      "group by folder then communities",
    ]);
    expect(candidates.slice(1).every((candidate) => candidate.resolution === "fuzzy")).toBe(true);
  });

  it("reads nesting and a scope", () => {
    const [row] = rows("group [kind = code] by Folder then community");
    expect(row).toMatchObject({
      label: "group [kind = code] by folder then community",
      resolution: "exact",
      commands: [
        {
          family: "grouping",
          kind: "add",
          spec: { keys: [{ kind: "folder" }, { kind: "field", field: "community" }], scope: byKind("code") },
        },
      ],
    });
    expect(row!.hint).toBe(
      "Sorts nodes where kind = code into Groups by folder (10 folders), then community (73 values). Arranges and outlines them."
    );
  });

  // Ticket 048: `communities` is the algorithm, `louvain` its alias, `community` the field.
  it("types communities for the algorithm and community for the field, louvain still running", () => {
    for (const text of ["group [kind = code] by Folder then communities", "group [kind = code] by Folder then louvain"]) {
      const [row] = rows(text);
      expect(row, text).toMatchObject({
        label: "group [kind = code] by folder then communities",
        resolution: "exact",
        commands: [
          {
            family: "grouping",
            kind: "add",
            spec: { keys: [{ kind: "folder" }, { kind: "algorithm", algorithm: "louvain" }], scope: byKind("code") },
          },
        ],
      });
      expect(runnable(row!), text).toBe(true);
      // The hint tells it from the file's own community field, which this data has.
      expect(row!.hint, text).toBe(
        "Sorts nodes where kind = code into Groups by folder (10 folders), then communities (groups found from the links, not the file's community field). Arranges and outlines them."
      );
      expect(row!.chips.map((chip) => chip.label), text).toEqual(["group by", "folder", "communities"]);
    }
    expect(rows("group by communities")[0]).toMatchObject({
      label: "group by communities",
      commands: [{ spec: { keys: [{ kind: "algorithm", algorithm: "louvain" }] } }],
    });
    expect(rows("group by community")[0]).toMatchObject({
      label: "group by community",
      commands: [{ spec: { keys: [{ kind: "field", field: "community" }] } }],
    });
  });

  // Ticket 048: a quoted key is a field, even one named like an algorithm word; printing quotes it so the line re-parses.
  it("reaches a field named like an algorithm word by quoting it, and prints the line quoted", () => {
    const named = {
      ...CONTEXT,
      groupingKeys: { ...VOCABULARY, fields: [...VOCABULARY.fields, { field: "communities", distinct: 5, covered: 392 }] },
    };
    const [quoted] = groupingCandidates('group by "communities"', named);
    expect(quoted).toMatchObject({
      label: 'group by "communities"',
      resolution: "exact",
      commands: [{ spec: { keys: [{ kind: "field", field: "communities" }] } }],
    });
    const [bare] = groupingCandidates("group by communities", named);
    expect(bare).toMatchObject({
      label: "group by communities",
      commands: [{ spec: { keys: [{ kind: "algorithm", algorithm: "louvain" }] } }],
    });
    // The printed line of the field is the quoted one, and it reads back to the field.
    const [again] = groupingCandidates(quoted!.label, named);
    expect(again).toMatchObject({ commands: [{ spec: { keys: [{ kind: "field", field: "communities" }] } }] });
  });

  it("says the plain hint where the data has no community field", () => {
    const noField = { ...CONTEXT, groupingKeys: { ...VOCABULARY, fields: VOCABULARY.fields.filter((entry) => entry.field !== "community") } };
    expect(groupingCandidates("group by communities", noField)[0]!.hint).toBe(
      "Sorts nodes into Groups by communities (groups found from the links). Arranges and outlines them."
    );
  });

  it("offers every key while the key is still to be typed, none of them running on their own", () => {
    for (const text of ["group", "group b", "group by", "group by "]) {
      const candidates = rows(text);
      // The palette shows 8 rows: the ninth key, `calls`, waits for a letter more ("group by c").
      expect(labels(candidates), text).toEqual([
        "group by folder",
        "group by community",
        "group by kind",
        "group by communities",
        "group by components",
        "group by k-core",
        "group by contains",
        "group by method",
      ]);
      expect(candidates.some(runnable), text).toBe(false);
    }
    expect(labels(rows("group by c"))).toContain("group by calls");
    expect(labels(rows("group by folder then "))).toEqual([
      "group by folder then community",
      "group by folder then kind",
      "group by folder then communities",
      "group by folder then components",
      "group by folder then k-core",
      "group by folder then contains",
      "group by folder then method",
      "group by folder then calls",
    ]);
    // "then" half-typed.
    expect(labels(rows("group by folder th")).slice(0, 2)).toEqual([
      "group by folder then community",
      "group by folder then kind",
    ]);
  });

  it("offers the query lines as a key, and runs `group by query lines`", () => {
    expect(labels(rows("group by que"))).toEqual(["group by queries"]);
    expect(labels(rows("group by folder then que"))).toEqual(["group by folder then queries"]);
    for (const text of ["group by queries", "group by query lines", "group by query"]) {
      const [row] = rows(text);
      expect(row, text).toMatchObject({
        label: "group by queries",
        resolution: "exact",
        disabled: false,
        commands: [{ family: "grouping", kind: "add", spec: { keys: [{ kind: "queries" }] } }],
      });
      expect(row!.hint, text).toBe("Sorts nodes into Groups by queries (each query line is a Group). Arranges and outlines them.");
      expect(runnable(row!), text).toBe(true);
    }
    expect(rows("group by query lines then folder")[0]).toMatchObject({
      label: "group by queries then folder",
      commands: [{ spec: { keys: [{ kind: "queries" }, { kind: "folder" }] } }],
    });
  });

  it("completes a partial key or a typo, but never runs it on a bare Enter", () => {
    const partial = rows("group by comm");
    expect(labels(partial)[0]).toBe("group by community");
    expect(partial.some(runnable)).toBe(false);
    const typo = rows("group by comunity");
    expect(labels(typo)).toEqual(["group by community"]);
    expect(typo[0]).toMatchObject({ resolution: "fuzzy", disabled: false });
    expect(typo.some(runnable)).toBe(false);
  });

  it("runs components and k-core, each hinted in its own words (#126)", () => {
    expect(rows("group by components")[0]).toMatchObject({
      label: "group by components",
      resolution: "exact",
      disabled: false,
      hint: "Sorts nodes into Groups by components (separate pieces, each held together by links). Arranges and outlines them.",
      commands: [{ family: "grouping", kind: "add", spec: { keys: [{ kind: "algorithm", algorithm: "components" }] } }],
    });
    expect(rows("group by k-core")[0]).toMatchObject({
      label: "group by k-core",
      resolution: "exact",
      disabled: false,
      commands: [{ family: "grouping", kind: "add", spec: { keys: [{ kind: "algorithm", algorithm: "k-core" }] } }],
    });
    expect(rows("group [kind = code] by k-core")[0]).toMatchObject({
      label: "group [kind = code] by k-core",
      disabled: false,
      commands: [{ spec: { keys: [{ kind: "algorithm", algorithm: "k-core" }], scope: byKind("code") } }],
    });
  });

  it("reads `group by meaning` as the notes' own grouping, not a key", () => {
    for (const text of ["group by meaning", "group by Meaning", "group by mean"]) {
      const row = rows(text).find(({ label }) => label === "group by meaning");
      expect(row).toMatchObject({ disabled: false, commands: [{ family: "grouping", kind: "byMeaning" }] });
    }
    expect(runnable(rows("group by meaning")[0]!)).toBe(true);
    expect(rows("group by folder then meaning")[0]).toMatchObject({
      disabled: true,
      hint: expect.stringContaining("Meaning groups notes on its own."),
    });
  });

  it("keeps a data field that is itself called meaning", () => {
    const groupingKeys = { ...VOCABULARY, fields: [{ field: "meaning", distinct: 3, covered: 30 }] };
    expect(groupingCandidates("group by meaning", { ...CONTEXT, groupingKeys })[0]).toMatchObject({
      commands: [{ kind: "add", spec: { keys: [{ kind: "field", field: "meaning" }] } }],
    });
  });

  it("explains what can't run, in plain words", () => {
    expect(rows("group by zzz")[0]).toMatchObject({
      disabled: true,
      hint: 'Can\'t run yet. No key called "zzz". Try folder, community or kind.',
    });
    expect(rows("group [kind = code by folder")[0]).toMatchObject({
      disabled: true,
      hint: 'Can\'t run yet. Close the scope with "]".',
    });
    expect(rows("group by folder then path")[0]).toMatchObject({
      disabled: true,
      hint: 'Can\'t run yet. Each key can be used once, and "folder" is there twice.',
    });
    for (const candidate of rows("group by zzz")) {
      expect(lowerCandidate(candidate)).toEqual([]);
      expect(candidate.hint).not.toMatch(/—/);
    }
  });

  it("stays out of the way of a name that only starts with the word", () => {
    expect(rows("Group of Seven")).toEqual([]);
    expect(rows("grouping")).toEqual([]);
    expect(isCommandShaped("Group of Seven")).toBe(false);
    expect(isCommandShaped("group by folder")).toBe(true);
  });
});

describe("parseCommandText routes group by to the Grouping rows", () => {
  it("returns only the Grouping rows for a group … by command", () => {
    const candidates = parseCommandText("group by community", CONTEXT);
    expect(candidates[0]).toMatchObject({ label: "group by community", resolution: "exact" });
    expect(candidates.every((candidate) => candidate.id.startsWith("grouping:"))).toBe(true);
  });

  it("adds the key completions to whatever else a bare group means", () => {
    const candidates = parseCommandText("group", CONTEXT);
    expect(labels(candidates)).toContain("group by folder");
  });
});

describe("the group by palette row with Bands (#211)", () => {
  it("runs a field's number in Bands, and nests one under a category", () => {
    const [first] = rows("group by folder then size in 4 bands");
    expect(first).toMatchObject({
      label: "group by folder then size in 4 bands",
      resolution: "exact",
      disabled: false,
      commands: [
        {
          family: "grouping",
          kind: "add",
          spec: { keys: [{ kind: "folder" }, { kind: "number", number: { of: "field", field: "size" } }] },
        },
      ],
    });
    expect(runnable(first!)).toBe(true);
  });

  it("refuses the same number twice, whatever its Bands", () => {
    const [row] = rows("group by size in 4 bands then size in 2 bands");
    expect(row!.disabled).toBe(true);
    expect(row!.hint).toMatch(/can be used once/);
  });
});

describe("the group by palette row with Graph facts (#216)", () => {
  const WITH_FACTS: QueryTextContext = {
    ...CONTEXT,
    groupingKeys: {
      ...VOCABULARY,
      facts: [{ fact: "number of links", kind: "number", hint: "how many links each node has" }],
    },
  };
  const factRows = (text: string) => groupingCandidates(text, WITH_FACTS);

  it("runs group by number of links in 4 bands, saying what the fact is", () => {
    const [first] = factRows("group by number of links in 4 bands");
    expect(first).toMatchObject({
      label: "group by number of links in 4 bands",
      resolution: "exact",
      disabled: false,
      commands: [
        { family: "grouping", kind: "add", spec: { keys: [{ kind: "number", number: { of: "fact", fact: "number of links" } }] } },
      ],
    });
    expect(first!.hint).toBe(
      "Sorts nodes into Groups by number of links in 4 bands (how many links each node has). Arranges and outlines them."
    );
    expect(runnable(first!)).toBe(true);
  });

  it("completes the start of its name to it, and offers it among the keys", () => {
    expect(labels(factRows("group by number of li")).at(0)).toBe("group by number of links in 4 bands");
    expect(labels(factRows("group by number of links")).at(0)).toBe("group by number of links in 4 bands");
    expect(labels(factRows("group by "))).toContain("group by number of links in 4 bands");
  });

  it("nests under it and over it", () => {
    expect(labels(factRows("group by number of links in 4 bands then folder")).at(0)).toBe(
      "group by number of links in 4 bands then folder"
    );
    expect(labels(factRows("group by folder then number of links")).at(0)).toBe("group by folder then number of links in 4 bands");
  });
});

describe("the group by palette row with ordered steps (ticket 127)", () => {
  it("runs a field in steps, and nests the old keys after it", () => {
    const [row] = rows("group by created in steps by month then communities");
    expect(row).toMatchObject({
      label: "group by created in steps by month then communities",
      resolution: "exact",
      disabled: false,
      commands: [
        {
          family: "grouping",
          kind: "add",
          spec: { keys: [{ kind: "order", field: "created", unit: "month" }, { kind: "algorithm", algorithm: "louvain" }] },
        },
      ],
    });
    expect(runnable(row!)).toBe(true);
  });

  it("refuses the same field in steps twice", () => {
    const [row] = rows("group by created in steps then created in steps by week");
    expect(row!.disabled).toBe(true);
    expect(row!.hint).toMatch(/can be used once/);
  });
});
