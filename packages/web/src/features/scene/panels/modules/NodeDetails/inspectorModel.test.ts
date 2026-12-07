import { describe, expect, it } from "vitest";

import {
  communityLabel,
  nodeProvenance,
  outlineGroupLabel,
  provenanceSentence,
} from "./inspectorModel";

import { queryResultRegistry } from "@/entities/query/lib/queryResultRegistryStore";
import { resultIdForNamedQuery, type NamedQuery } from "@/entities/query/model/namedQuery";

const recordQueryResult = (resultId: string, nodeIds: string[]) =>
  queryResultRegistry.register({ kind: "pipeline", resultId, nodeIds: new Set(nodeIds) });

const query = (id: string, overrides: Partial<NamedQuery> = {}): NamedQuery =>
  ({
    id,
    label: `Query ${id}`,
    handle: id,
    origin: "user",
    producer: { kind: "pipeline", source: { kind: "all" }, effectors: [] },
    ...overrides,
  }) as unknown as NamedQuery;

describe("nodeProvenance", () => {
  it("names the first user query holding the node, then the others", () => {
    const a = query("a");
    const b = query("b");
    const c = query("c");
    recordQueryResult(resultIdForNamedQuery(a), ["n1", "n2"]);
    recordQueryResult(resultIdForNamedQuery(b), ["n2"]);
    recordQueryResult(resultIdForNamedQuery(c), ["n2"]);

    expect(nodeProvenance("n2", [a, b, c], {})).toEqual({ from: "Query a", alsoIn: ["Query b", "Query c"] });
    expect(nodeProvenance("n1", [a, b, c], {})).toEqual({ from: "Query a", alsoIn: [] });
    expect(nodeProvenance("n9", [a, b, c], {})).toEqual({ from: null, alsoIn: [] });
  });

  it("ignores disabled queries and system or selection machinery", () => {
    const off = query("off", { enabled: false });
    const system = query("system:thing", { origin: "system" });
    const selection = query("selection:current");
    for (const q of [off, system, selection]) recordQueryResult(resultIdForNamedQuery(q), ["n5"]);
    expect(nodeProvenance("n5", [off, system, selection], {})).toEqual({ from: null, alsoIn: [] });
  });
});

describe("provenanceSentence", () => {
  it("reads as plain words", () => {
    expect(provenanceSentence({ from: null, alsoIn: [] })).toBeNull();
    expect(provenanceSentence({ from: "Path to Confucius", alsoIn: [] })).toBe("From Path to Confucius");
    expect(provenanceSentence({ from: "A", alsoIn: ["B", "C"] })).toBe("From A, also in B, C");
  });
});

describe("communityLabel", () => {
  it("uses the name the data gives the group", () => {
    expect(communityLabel({ name: "Renaissance art", ordinal: null }, 5)).toBe("Renaissance art");
  });

  it("numbers an unnamed group the way territories do: Group N of M", () => {
    expect(communityLabel({ name: "Group 3", ordinal: 3 }, 7)).toBe("Group 3 of 7");
  });

  it("is empty for a node in no group", () => {
    expect(communityLabel(undefined, 0)).toBeNull();
  });
});

describe("outlineGroupLabel: the node's Group in the Outline Grouping (#124)", () => {
  const outline = {
    groups: [
      { id: "src", label: "src" },
      { id: "src|services", label: "services" },
      { id: "src|services|c3", label: "EPUB Bible Import" },
    ],
    membership: new Map<string, readonly string[]>([
      ["epub", ["src", "src|services", "src|services|c3"]],
      ["main", ["src"]],
    ]),
  };

  it("names the node's innermost Group, as its territory and its name on the map do", () => {
    expect(outlineGroupLabel(outline, "epub")).toEqual({
      label: "EPUB Bible Import",
      path: "src / services / EPUB Bible Import",
    });
    expect(outlineGroupLabel(outline, "main")).toEqual({ label: "src", path: "src" });
  });

  it("is empty for a node in no Group", () => {
    expect(outlineGroupLabel(outline, "loner")).toBeNull();
  });
});

