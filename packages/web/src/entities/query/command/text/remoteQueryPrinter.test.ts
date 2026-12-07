import { describe, expect, it } from "vitest";

import { printRemoteQuery } from "./remoteQueryPrinter";

import type { RemoteOperation, RemoteQueryPlan } from "@/entities/query/model/remoteQuery";

const planFor = (operation: RemoteOperation): RemoteQueryPlan => ({
  kind: "remote",
  connectorId: "wikidata",
  sourceId: "source-1",
  sourceName: "Wikidata Explorer",
  operation,
});

const ada = { id: "Q7259", label: "Ada Lovelace" };
const marie = { id: "Q7186", label: "Marie Curie" };
const dna = { id: "Q7430", label: "DNA" };
const rna = { id: "Q11053", label: "RNA" };
const pyramids = { id: "Q7371", label: "Egyptian pyramids" };
/** An unresolved term never got a connector id — it must never print a ref. */
const unresolvedAda = { id: "", label: "Ada Lovelace" };

describe("printRemoteQuery", () => {
  it("prints a resolved lookup as a Label (Id) ref, omitting depth 0 for the shortest phrase", () => {
    expect(printRemoteQuery(planFor({ kind: "lookup", entity: ada, depth: 0, direction: "both", limit: 80 })))
      .toBe("find Ada Lovelace (Q7259)");
  });

  it("prints depth for a neighborhood lookup, ref and all", () => {
    expect(printRemoteQuery(planFor({ kind: "lookup", entity: ada, depth: 1, direction: "both", limit: 80 })))
      .toBe("find Ada Lovelace (Q7259) depth 1");
    expect(printRemoteQuery(planFor({ kind: "lookup", entity: ada, depth: 2, direction: "both", limit: 80 })))
      .toBe("find Ada Lovelace (Q7259) depth 2");
  });

  it("never prints parens for an unresolved lookup entity", () => {
    expect(printRemoteQuery(planFor({ kind: "lookup", entity: unresolvedAda, depth: 0, direction: "both", limit: 80 })))
      .toBe("find Ada Lovelace");
  });

  it("prints a single-endpoint path with every endpoint as a ref", () => {
    expect(printRemoteQuery(planFor({ kind: "path", sources: [dna], targets: [pyramids] })))
      .toBe("fetch path DNA (Q7430) to Egyptian pyramids (Q7371)");
  });

  it("prints a quoted intent for a semantic path", () => {
    expect(printRemoteQuery(planFor({ kind: "path", sources: [dna], targets: [pyramids], semantic: { intent: "shared discoverers" } })))
      .toBe('fetch path DNA (Q7430) to Egyptian pyramids (Q7371) intent "shared discoverers"');
  });

  it("separates multiple path endpoints with a token the parser can split on", () => {
    // Endpoints are set-valued (multi-source/target BFS). The separator must not
    // be a bare comma: entity labels contain commas (e.g. "Frankfurt, Germany"),
    // so splitting a printed phrase on "," would invent endpoints that were never
    // authored. `and` matches the filter conjunction already in the grammar.
    expect(printRemoteQuery(planFor({ kind: "path", sources: [dna, rna], targets: [pyramids] })))
      .toBe("fetch path DNA (Q7430) and RNA (Q11053) to Egyptian pyramids (Q7371)");
  });

  it("prints every path endpoint as a ref, sources and targets alike", () => {
    expect(printRemoteQuery(planFor({ kind: "path", sources: [ada, marie], targets: [dna] })))
      .toBe("fetch path Ada Lovelace (Q7259) and Marie Curie (Q7186) to DNA (Q7430)");
  });

  it("prints match type and entity-valued predicates as Label (Id) refs, property stays label", () => {
    expect(printRemoteQuery(planFor({
      kind: "match",
      type: { id: "Q5", label: "human" },
      predicates: [
        { kind: "entity", property: { id: "P19", label: "place of birth" }, value: { id: "Q64", label: "Berlin" } },
      ],
      limit: 80,
    }))).toBe("find human (Q5) where place of birth:Berlin (Q64) limit 80");
  });

  it("never prints parens for an id-less match type", () => {
    expect(printRemoteQuery(planFor({
      kind: "match",
      type: { id: "", label: "human" },
      predicates: [
        { kind: "entity", property: { id: "P19", label: "place of birth" }, value: { id: "Q64", label: "Berlin" } },
      ],
      limit: 80,
    }))).toBe("find human where place of birth:Berlin (Q64) limit 80");
  });

  it("prints a numeric predicate with its comparison operator", () => {
    expect(printRemoteQuery(planFor({
      kind: "match",
      type: { id: "Q11424", label: "film" },
      predicates: [{ kind: "number", property: { id: "P577", label: "publication date" }, op: ">", value: 1990 }],
      limit: 80,
    }))).toBe("find film (Q11424) where publication date>1990 limit 80");
  });

  it("prints the connector-neutral operations", () => {
    expect(printRemoteQuery(planFor({ kind: "load" }))).toBe("load");
    expect(printRemoteQuery(planFor({ kind: "semantic", text: "climate", threshold01: 0.35, limit: 500 })))
      .toBe("semantic climate threshold 0.35 limit 500");
  });

  describe("expand", () => {
    const placeOfBirth = { id: "P19", label: "place of birth" };
    const berlin = { id: "Q64", label: "Berlin" };

    it("prints the triple form with a leading ? for direction in", () => {
      expect(printRemoteQuery(planFor({
        kind: "expand", anchor: berlin, property: placeOfBirth, direction: "in", limit: 80,
      }))).toBe("? place of birth Berlin (Q64)");
    });

    it("prints the triple form with a trailing ? for direction out", () => {
      expect(printRemoteQuery(planFor({
        kind: "expand", anchor: ada, property: placeOfBirth, direction: "out", limit: 80,
      }))).toBe("Ada Lovelace (Q7259) place of birth ?");
    });

    it("never prints parens for an id-less anchor", () => {
      expect(printRemoteQuery(planFor({
        kind: "expand", anchor: { id: "", label: "Berlin" }, property: placeOfBirth, direction: "in", limit: 80,
      }))).toBe("? place of birth Berlin");
    });
  });
  describe("load", () => {
    it("prints a whole load as `load`", () => {
      expect(printRemoteQuery(planFor({ kind: "load" }))).toBe("load");
    });

    it("prints a load within roots, quoting each", () => {
      expect(printRemoteQuery(planFor({ kind: "load", within: { roots: ["a/b", "c.md"] } }))).toBe('load within "a/b", "c.md"');
    });

    it("prints hops only when they are not one", () => {
      expect(printRemoteQuery(planFor({ kind: "load", within: { roots: ["c.md"], hops: 2 } }))).toBe('load within "c.md" hops 2');
      expect(printRemoteQuery(planFor({ kind: "load", within: { roots: ["c.md"], hops: 1 } }))).toBe('load within "c.md"');
    });

    it("prints a depth, including 0, after the hops", () => {
      expect(printRemoteQuery(planFor({ kind: "load", within: { roots: ["c.md"], depth: 1 } }))).toBe('load within "c.md" depth 1');
      expect(printRemoteQuery(planFor({ kind: "load", within: { roots: ["c.md"], depth: 0 } }))).toBe('load within "c.md" depth 0');
      expect(printRemoteQuery(planFor({ kind: "load", within: { roots: ["c.md"], hops: 2, depth: 2 } }))).toBe('load within "c.md" hops 2 depth 2');
    });
  });
});
