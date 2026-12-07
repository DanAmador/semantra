import { describe, expect, it } from "vitest";

import { collectQueryRefs, groupingDeps } from "./collectQueryRefs";
import {
  andEffector,
  byKind,
  byQueryResult,
  derive,
  edgePattern,
  inGroup,
  pathThrough,
  neighbors,
  notEffector,
  orEffector,
} from "./derivedQuery";

const sorted = (set: Set<string>) => [...set].sort();

describe("collectQueryRefs", () => {
  it("returns no refs for a ref-free source", () => {
    expect(collectQueryRefs(byKind("Person")).size).toBe(0);
  });

  it("finds a top-level byQueryResult ref", () => {
    expect(sorted(collectQueryRefs(byQueryResult("named:a")))).toEqual(["named:a"]);
  });

  it("recurses through not/and/or sources", () => {
    const source = {
      kind: "or" as const,
      sources: [
        byQueryResult("named:a"),
        { kind: "and" as const, sources: [byQueryResult("named:b"), byKind("Person")] },
        { kind: "not" as const, source: byQueryResult("named:c") },
      ],
    };
    expect(sorted(collectQueryRefs(source))).toEqual([
      "named:a",
      "named:b",
      "named:c",
    ]);
  });

  it("recurses through a derive source and its effectors", () => {
    const source = derive(byQueryResult("named:a"), [
      neighbors(1, "both"),
      andEffector(byQueryResult("named:b")),
    ]);
    expect(sorted(collectQueryRefs(source))).toEqual(["named:a", "named:b"]);
  });

  it("recurses through an edgePattern's from and to endpoints", () => {
    const source = edgePattern(
      byQueryResult("named:from"),
      "out",
      undefined,
      byQueryResult("named:to")
    );
    expect(sorted(collectQueryRefs(source))).toEqual(["named:from", "named:to"]);
  });

  it("finds a ref nested in an edgePattern from when to has no ref", () => {
    const source = edgePattern(byQueryResult("named:x"), "out", undefined, byKind("Y"));
    expect(sorted(collectQueryRefs(source))).toEqual(["named:x"]);
  });

  it("collects refs nested in not/and/or effectors of the top expression", () => {
    const refs = collectQueryRefs(byKind("Person"), [
      notEffector(byQueryResult("named:a")),
      orEffector(derive(byQueryResult("named:b"), [])),
    ]);
    expect(sorted(refs)).toEqual(["named:a", "named:b"]);
  });
});

describe("groupingDeps", () => {
  it("finds the Grouping lines inGroup Sources read, through every Source shape", () => {
    const source = {
      kind: "or" as const,
      sources: [
        inGroup("grouping:a", "g"),
        { kind: "not" as const, source: inGroup("grouping:b", "g") },
        pathThrough([byKind("Person"), inGroup("grouping:c", "g")]),
        edgePattern(inGroup("grouping:d", "g"), "out", "knows", inGroup("grouping:e", "g")),
        derive(byKind("Person"), [andEffector(inGroup("grouping:f", "g"))]),
      ],
    };
    expect([...groupingDeps(source, [orEffector(inGroup("grouping:h", "g"))])].sort()).toEqual([
      "grouping:a",
      "grouping:b",
      "grouping:c",
      "grouping:d",
      "grouping:e",
      "grouping:f",
      "grouping:h",
    ]);
  });

  it("reads no Grouping from a byQueryResult or a ref-free source", () => {
    expect(groupingDeps(byQueryResult("named:a")).size).toBe(0);
    expect(groupingDeps(byKind("Person")).size).toBe(0);
  });
});
