import { describe, expect, it } from "vitest";

import { byKind, derive, filter } from "./derivedQuery";
import {
  groupingAlgorithmAvailable,
  groupingCharacter,
  groupingKeyCharacter,
  groupingSpecKey,
  foldAtLayer,
  foldWithGroup,
  normalizeFold,
  paintsNodes,
  resolveGroupingFlagHolders,
  sameFold,
  type GroupingKey,
  type GroupingProducer,
} from "./grouping";

const folder: GroupingKey = { kind: "folder" };
const community: GroupingKey = { kind: "field", field: "community" };
const contains: GroupingKey = { kind: "relation", relation: "contains" };
const louvain: GroupingKey = { kind: "algorithm", algorithm: "louvain" };

const grouping = (
  keys: GroupingKey[],
  flags: Partial<Pick<GroupingProducer, "arrange" | "outline">> = {}
): GroupingProducer => ({ kind: "grouping", keys, arrange: false, outline: false, ...flags });

describe("grouping character (owner ruling #122 Q2)", () => {
  it("calls fields and algorithms category keys, folders and relations structural", () => {
    expect(groupingKeyCharacter(community)).toBe("category");
    expect(groupingKeyCharacter(louvain)).toBe("category");
    expect(groupingKeyCharacter(folder)).toBe("structural");
    expect(groupingKeyCharacter(contains)).toBe("structural");
  });

  it("reads a whole Grouping as category, structural or mixed", () => {
    expect(groupingCharacter([community])).toBe("category");
    expect(groupingCharacter([folder, contains])).toBe("structural");
    expect(groupingCharacter([folder, community])).toBe("mixed");
  });
});

describe("groupingSpecKey", () => {
  it("is the same for equal specs and differs for another key order or scope", () => {
    expect(groupingSpecKey({ keys: [folder, community] })).toBe(
      groupingSpecKey({ keys: [{ kind: "folder" }, { kind: "field", field: "community" }] })
    );
    expect(groupingSpecKey({ keys: [folder, community] })).not.toBe(
      groupingSpecKey({ keys: [community, folder] })
    );
    expect(groupingSpecKey({ keys: [folder], scope: byKind("code") })).not.toBe(
      groupingSpecKey({ keys: [folder] })
    );
    expect(
      groupingSpecKey({ keys: [folder], scope: derive(byKind("code"), [filter("community", "=", "3")]) })
    ).toBe(groupingSpecKey({ keys: [folder], scope: derive(byKind("code"), [filter("community", "=", "3")]) }));
  });

  it("ignores the Arrange and Outline switches and the enable stamp, which never change membership", () => {
    const stamped: GroupingProducer = { ...grouping([folder], { outline: true }), enabledSeq: 9 };
    expect(groupingSpecKey(grouping([folder], { arrange: true }))).toBe(groupingSpecKey(stamped));
  });

  it("ignores the fold, which changes what the Scene shows of the Groups and never membership", () => {
    const folded: GroupingProducer = { ...grouping([folder]), fold: { layer: 2, open: ["a"], shut: ["b"] } };
    expect(groupingSpecKey(folded)).toBe(groupingSpecKey(grouping([folder])));
  });

  it("does not depend on the order an object's fields were written in", () => {
    // Structurally equal scopes built in another field order are the same Grouping.
    const scope = derive(byKind("code"), [filter("community", "=", "3")]);
    const reordered = {
      effectors: [{ value: "3", op: "=" as const, attr: "community", kind: "filter" as const }],
      source: { nodeKind: "code", kind: "byKind" as const },
      kind: "derive" as const,
    };
    expect(groupingSpecKey({ keys: [folder], scope: reordered })).toBe(
      groupingSpecKey({ keys: [folder], scope })
    );
  });
});

describe("groupingAlgorithmAvailable", () => {
  it("runs louvain, components and k-core (#126)", () => {
    expect(groupingAlgorithmAvailable("louvain")).toBe(true);
    expect(groupingAlgorithmAvailable("components")).toBe(true);
    expect(groupingAlgorithmAvailable("k-core")).toBe(true);
  });
});

describe("resolveGroupingFlagHolders", () => {
  interface Row {
    id: string;
    enabled?: boolean;
    producer: GroupingProducer | { kind: "pipeline" };
  }
  const producerOf = (row: Row) => (row.producer.kind === "grouping" ? row.producer : undefined);

  it("finds the enabled Grouping holding each switch", () => {
    const rows: Row[] = [
      { id: "a", producer: grouping([folder], { arrange: true }) },
      { id: "p", producer: { kind: "pipeline" } },
      { id: "b", producer: grouping([community], { outline: true }) },
    ];
    const holders = resolveGroupingFlagHolders(rows, producerOf);
    expect(holders.arrange?.id).toBe("a");
    expect(holders.outline?.id).toBe("b");
  });

  it("skips a switched-off Grouping even when it still holds a switch", () => {
    const rows: Row[] = [
      { id: "a", enabled: false, producer: grouping([folder], { arrange: true, outline: true }) },
    ];
    expect(resolveGroupingFlagHolders(rows, producerOf)).toEqual({});
  });

  it("gives a switch two enabled lines claim to the one switched on most recently", () => {
    // Fix round 1 (controller ruling): the plain on/off switch, a Block or an undo can turn an
    // older line back on without the Grouping commands. The line switched on last holds the
    // switches it keeps, wherever it sits in the list.
    const rows: Row[] = [
      { id: "old", producer: { ...grouping([folder], { arrange: true, outline: true }), enabledSeq: 5 } },
      { id: "new", producer: { ...grouping([community], { outline: true }), enabledSeq: 2 } },
    ];
    const holders = resolveGroupingFlagHolders(rows, producerOf);
    expect(holders.arrange?.id).toBe("old");
    expect(holders.outline?.id).toBe("old");

    const reversed: Row[] = [
      { id: "old", producer: { ...grouping([folder], { arrange: true, outline: true }), enabledSeq: 1 } },
      { id: "new", producer: { ...grouping([community], { outline: true }), enabledSeq: 2 } },
    ];
    expect(resolveGroupingFlagHolders(reversed, producerOf).outline?.id).toBe("new");
    expect(resolveGroupingFlagHolders(reversed, producerOf).arrange?.id).toBe("old");
  });

  it("falls back to list order for lines that carry no stamp", () => {
    const rows: Row[] = [
      { id: "first", producer: grouping([folder], { outline: true }) },
      { id: "second", producer: grouping([community], { outline: true }) },
    ];
    expect(resolveGroupingFlagHolders(rows, producerOf).outline?.id).toBe("second");
  });
});

describe("paintsNodes", () => {
  const queries: GroupingKey = { kind: "queries" };

  it("is off when the field is absent, except for a line whose first key is queries", () => {
    expect(paintsNodes(grouping([folder]))).toBe(false);
    expect(paintsNodes(grouping([queries]))).toBe(true);
    expect(paintsNodes(grouping([queries, folder]))).toBe(true);
    expect(paintsNodes(grouping([folder, queries]))).toBe(false);
  });

  it("follows the field once it is set, whatever the first key", () => {
    expect(paintsNodes({ ...grouping([folder]), paintNodes: true })).toBe(true);
    expect(paintsNodes({ ...grouping([queries]), paintNodes: false })).toBe(false);
  });

  it("is left out of the spec key, like the colours", () => {
    const painting: GroupingProducer = { ...grouping([folder]), paintNodes: true };
    expect(groupingSpecKey(painting)).toBe(groupingSpecKey(grouping([folder])));
  });
});

describe("normalizeFold", () => {
  it("is null when nothing is folded, so an unfolded line carries no field", () => {
    expect(normalizeFold(null)).toBeNull();
    expect(normalizeFold(undefined)).toBeNull();
    expect(normalizeFold({ layer: 0 })).toBeNull();
    expect(normalizeFold({ layer: 0, open: [], shut: [] })).toBeNull();
    expect(normalizeFold({ layer: -3, open: [""], shut: [] })).toBeNull();
  });

  it("makes the layer a whole number from 0", () => {
    expect(normalizeFold({ layer: 2 })).toEqual({ layer: 2 });
    expect(normalizeFold({ layer: 2.9 })).toEqual({ layer: 2 });
    expect(normalizeFold({ layer: 0.9 })).toBeNull();
    expect(normalizeFold({ layer: -1 })).toBeNull();
    expect(normalizeFold({ layer: Number.NaN })).toBeNull();
    expect(normalizeFold({ layer: Number.POSITIVE_INFINITY })).toBeNull();
    expect(normalizeFold({ layer: -1, shut: ["g"] })).toEqual({ layer: 0, shut: ["g"] });
  });

  it("keeps a fold that is only Groups folded by themselves, at layer 0", () => {
    expect(normalizeFold({ layer: 0, shut: ["b", "a"] })).toEqual({ layer: 0, shut: ["a", "b"] });
  });

  it("sorts each list, keeps each Group once and drops an empty list and an empty id", () => {
    expect(normalizeFold({ layer: 1, open: ["c", "a", "c", "b", ""], shut: [] })).toEqual({
      layer: 1,
      open: ["a", "b", "c"],
    });
  });

  it("keeps the two lists apart: a Group in both is shut", () => {
    expect(normalizeFold({ layer: 1, open: ["a", "b"], shut: ["b", "c"] })).toEqual({
      layer: 1,
      open: ["a"],
      shut: ["b", "c"],
    });
    expect(normalizeFold({ layer: 1, open: ["a"], shut: ["a"] })).toEqual({ layer: 1, shut: ["a"] });
  });

  it("leaves no key for a list that came out empty", () => {
    const fold = normalizeFold({ layer: 1, open: ["a"], shut: ["a"] })!;
    expect("open" in fold).toBe(false);
    expect("shut" in normalizeFold({ layer: 1, shut: [] })!).toBe(false);
  });

  it("does not change what it was given, and is idempotent", () => {
    const given = { layer: 1.5, open: ["b", "a"], shut: ["a"] };
    const once = normalizeFold(given);
    expect(given).toEqual({ layer: 1.5, open: ["b", "a"], shut: ["a"] });
    expect(normalizeFold(once)).toEqual(once);
  });
});

describe("foldWithGroup", () => {
  it("opens a Group and takes it out of shut", () => {
    expect(foldWithGroup({ layer: 1, shut: ["a"] }, "a", "open")).toEqual({ layer: 1, open: ["a"] });
  });

  it("shuts a Group and takes it out of open", () => {
    expect(foldWithGroup({ layer: 1, open: ["a", "b"] }, "a", "shut")).toEqual({
      layer: 1,
      open: ["b"],
      shut: ["a"],
    });
  });

  it("clears a Group from both lists and leaves the others and the layer", () => {
    expect(foldWithGroup({ layer: 2, open: ["a", "b"], shut: ["c"] }, "a", "clear")).toEqual({
      layer: 2,
      open: ["b"],
      shut: ["c"],
    });
    expect(foldWithGroup({ layer: 2, shut: ["c"] }, "c", "clear")).toEqual({ layer: 2 });
  });

  it("starts from nothing folded, and comes back null when nothing is left", () => {
    expect(foldWithGroup(null, "a", "shut")).toEqual({ layer: 0, shut: ["a"] });
    expect(foldWithGroup(undefined, "a", "open")).toEqual({ layer: 0, open: ["a"] });
    expect(foldWithGroup({ layer: 0, shut: ["a"] }, "a", "clear")).toBeNull();
    expect(foldWithGroup(null, "a", "clear")).toBeNull();
  });

  it("is the same fold when the Group already reads that way", () => {
    const fold = { layer: 1, open: ["a"] };
    expect(sameFold(foldWithGroup(fold, "a", "open"), fold)).toBe(true);
  });

  it("does not change the fold it was given", () => {
    const fold = { layer: 1, open: ["a"], shut: ["b"] };
    foldWithGroup(fold, "b", "open");
    expect(fold).toEqual({ layer: 1, open: ["a"], shut: ["b"] });
  });
});

describe("foldAtLayer", () => {
  it("sets the layer and clears open and shut, since a press starts over", () => {
    expect(foldAtLayer({ layer: 1, open: ["a"], shut: ["b"] }, 2)).toEqual({ layer: 2 });
    expect(foldAtLayer(null, 3)).toEqual({ layer: 3 });
  });

  it("is null at layer 0, which unfolds everything, the lists included", () => {
    expect(foldAtLayer({ layer: 2, open: ["a"], shut: ["b"] }, 0)).toBeNull();
  });

  it("clamps to 0 through the top rung when it is known", () => {
    expect(foldAtLayer(null, 7, 3)).toEqual({ layer: 3 });
    expect(foldAtLayer({ layer: 2 }, -2, 3)).toBeNull();
    expect(foldAtLayer(null, 2, 3)).toEqual({ layer: 2 });
    expect(foldAtLayer(null, 2, 0)).toBeNull();
  });

  it("lets a layer above the top stand when no top is given", () => {
    expect(foldAtLayer(null, 99)).toEqual({ layer: 99 });
  });

  it("makes a fractional or NaN layer a whole one", () => {
    expect(foldAtLayer(null, 1.8)).toEqual({ layer: 1 });
    expect(foldAtLayer({ layer: 2 }, Number.NaN)).toBeNull();
    expect(foldAtLayer(null, 2, Number.NaN)).toEqual({ layer: 2 });
  });
});

describe("sameFold", () => {
  it("reads nothing folded the same however it is written", () => {
    expect(sameFold(null, undefined)).toBe(true);
    expect(sameFold(undefined, { layer: 0 })).toBe(true);
    expect(sameFold({ layer: 0, open: [] }, null)).toBe(true);
  });

  it("compares the normalized folds: order, repeats and a fraction do not matter", () => {
    expect(sameFold({ layer: 1.4, open: ["b", "a", "a"] }, { layer: 1, open: ["a", "b"] })).toBe(true);
  });

  it("tells a different layer, open list or shut list apart", () => {
    expect(sameFold({ layer: 1 }, { layer: 2 })).toBe(false);
    expect(sameFold({ layer: 1, open: ["a"] }, { layer: 1 })).toBe(false);
    expect(sameFold({ layer: 1, open: ["a"] }, { layer: 1, open: ["b"] })).toBe(false);
    expect(sameFold({ layer: 1, open: ["a"] }, { layer: 1, shut: ["a"] })).toBe(false);
    expect(sameFold({ layer: 1 }, null)).toBe(false);
  });
});
