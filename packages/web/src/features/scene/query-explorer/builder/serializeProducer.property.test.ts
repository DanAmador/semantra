/**
 * Property-based (fast-check) round-trip tests: fuzzes random Source/Effector trees and
 * asserts they never throw, tokenize, and serialize deterministically.
 * Known non-round-trips: byEdgeId reparses as byId, byId([]) serializes as "all".
 */
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";

import {
  serializeArrow,
  serializeEffectors,
  serializePredicateBrackets,
  serializeSource,
} from "./serializeProducer";

import { tokenize } from "@/entities/query/command/text/tokenize";
import type {
  Effector,
  PredicateOp,
  Source,
  SourceDirection,
} from "@/entities/query/model/derivedQuery";

// ---------------------------------------------------------------------------
// Arbitraries
// ---------------------------------------------------------------------------

const arbDirection = (): fc.Arbitrary<SourceDirection> =>
  fc.constantFrom("in", "out", "both");

const arbEdgeType = (): fc.Arbitrary<string> =>
  fc.stringMatching(/^[a-zA-Z][a-zA-Z0-9]{1,12}$/);

const arbKind = (): fc.Arbitrary<string> =>
  fc.stringMatching(/^[A-Z][a-zA-Z]{1,12}$/);

const arbHandle = (): fc.Arbitrary<string> =>
  fc.stringMatching(/^[a-z][a-z0-9]{1,10}$/);

const arbPredicateOp = (): fc.Arbitrary<PredicateOp> =>
  fc.constantFrom("=", "!=", "~", ">", ">=", "<", "<=");

const arbAttrName = (): fc.Arbitrary<string> =>
  fc.stringMatching(/^[a-zA-Z][a-zA-Z0-9]{1,10}$/);

const arbScalarValue = (): fc.Arbitrary<string> =>
  fc.stringMatching(/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,10}$/);

/** Leaf sources — no recursion, suitable as terminals. */
const arbLeafSource = (): fc.Arbitrary<Source> =>
  fc.oneof(
    fc.constant<Source>({ kind: "all" }),
    arbKind().map<Source>((nodeKind) => ({ kind: "byKind", nodeKind })),
    fc
      .array(fc.uuid(), { minLength: 1, maxLength: 3 })
      .map<Source>((ids) => ({ kind: "byId", ids })),
    fc
      .tuple(arbEdgeType(), arbDirection())
      .map<Source>(([edgeType, direction]) => ({ kind: "byEdge", edgeType, direction })),
    arbHandle().map<Source>((handle) => ({
      kind: "byQueryResult",
      queryId: `named:${handle}`,
    })),
  );

/** One level of compound sources wrapping leaves. */
const arbCompoundSource = (leaf: fc.Arbitrary<Source>): fc.Arbitrary<Source> =>
  fc.oneof(
    leaf.map<Source>((source) => ({ kind: "not", source })),
    fc
      .array(leaf, { minLength: 2, maxLength: 3 })
      .map<Source>((sources) => ({ kind: "and", sources })),
    fc
      .array(leaf, { minLength: 2, maxLength: 3 })
      .map<Source>((sources) => ({ kind: "or", sources })),
    fc
      .tuple(leaf, fc.integer({ min: 1, max: 3 }), arbDirection())
      .map<Source>(([source, depth, direction]) => ({
        kind: "derive",
        source,
        effectors: [{ kind: "neighbors", depth, direction }],
      })),
    fc
      .tuple(leaf, arbDirection(), fc.option(arbEdgeType(), { nil: undefined }))
      .map<Source>(([from, direction, edgeType]) => ({
        kind: "edgePattern",
        from,
        direction,
        edgeType: edgeType ?? undefined,
      })),
  );

const arbSource = (): fc.Arbitrary<Source> =>
  fc.oneof(
    { arbitrary: arbLeafSource(), weight: 3 },
    { arbitrary: arbCompoundSource(arbLeafSource()), weight: 1 },
  );

const arbNeighborsEffector = (): fc.Arbitrary<Effector> =>
  fc
    .tuple(fc.integer({ min: 1, max: 5 }), arbDirection())
    .map(([depth, direction]) => ({ kind: "neighbors" as const, depth, direction }));

const arbFilterEffector = (): fc.Arbitrary<Effector> =>
  fc
    .tuple(arbAttrName(), arbPredicateOp(), arbScalarValue())
    .map(([attr, op, value]) => ({ kind: "filter" as const, attr, op, value }));

const noHandle = () => undefined;

// ---------------------------------------------------------------------------
// serializeArrow
// ---------------------------------------------------------------------------

describe("serializeArrow — property tests", () => {
  it("always returns a non-empty string", () => {
    fc.assert(
      fc.property(
        arbDirection(),
        fc.option(arbEdgeType(), { nil: undefined }),
        (direction, edgeType) => {
          const result = serializeArrow(direction, edgeType ?? undefined);
          expect(result.length).toBeGreaterThan(0);
        },
      ),
    );
  });

  it("contains edgeType when provided", () => {
    fc.assert(
      fc.property(arbDirection(), arbEdgeType(), (direction, edgeType) => {
        const result = serializeArrow(direction, edgeType);
        expect(result).toContain(edgeType);
      }),
    );
  });

  it("out direction always ends with '>'", () => {
    fc.assert(
      fc.property(fc.option(arbEdgeType(), { nil: undefined }), (edgeType) => {
        const result = serializeArrow("out", edgeType ?? undefined);
        expect(result.endsWith(">")).toBe(true);
      }),
    );
  });

  it("in direction always starts with '<'", () => {
    fc.assert(
      fc.property(fc.option(arbEdgeType(), { nil: undefined }), (edgeType) => {
        const result = serializeArrow("in", edgeType ?? undefined);
        expect(result.startsWith("<")).toBe(true);
      }),
    );
  });

  it("both direction never starts with '<' or ends with '>'", () => {
    fc.assert(
      fc.property(fc.option(arbEdgeType(), { nil: undefined }), (edgeType) => {
        const result = serializeArrow("both", edgeType ?? undefined);
        expect(result.startsWith("<")).toBe(false);
        expect(result.endsWith(">")).toBe(false);
      }),
    );
  });
});

// ---------------------------------------------------------------------------
// serializePredicateBrackets
// ---------------------------------------------------------------------------

describe("serializePredicateBrackets — property tests", () => {
  it("always wraps in [ ]", () => {
    fc.assert(
      fc.property(
        fc.array(
          fc
            .tuple(arbAttrName(), arbPredicateOp(), arbScalarValue())
            .map(([attr, op, value]) => ({ kind: "filter" as const, attr, op, value })),
          { minLength: 1, maxLength: 5 },
        ),
        (filters) => {
          const result = serializePredicateBrackets(filters);
          expect(result.startsWith("[")).toBe(true);
          expect(result.endsWith("]")).toBe(true);
        },
      ),
    );
  });

  it("contains every attr name", () => {
    fc.assert(
      fc.property(
        fc.array(
          fc
            .tuple(arbAttrName(), arbPredicateOp(), arbScalarValue())
            .map(([attr, op, value]) => ({ kind: "filter" as const, attr, op, value })),
          { minLength: 1, maxLength: 4 },
        ),
        (filters) => {
          const result = serializePredicateBrackets(filters);
          for (const f of filters) {
            expect(result).toContain(f.attr);
            expect(result).toContain(f.op);
          }
        },
      ),
    );
  });

  it("values with spaces are quoted", () => {
    const filter = { kind: "filter" as const, attr: "name", op: "=" as const, value: "Ada Lovelace" };
    const result = serializePredicateBrackets([filter]);
    expect(result).toContain('"Ada Lovelace"');
  });
});

// ---------------------------------------------------------------------------
// serializeSource — property tests
// ---------------------------------------------------------------------------

describe("serializeSource — property tests", () => {
  it("never throws and always returns a non-empty string", () => {
    fc.assert(
      fc.property(arbSource(), (source) => {
        const result = serializeSource(source, noHandle);
        expect(typeof result).toBe("string");
        expect(result.length).toBeGreaterThan(0);
      }),
      { numRuns: 500 },
    );
  });

  it("byKind always contains 'kind:<name>'", () => {
    fc.assert(
      fc.property(arbKind(), (nodeKind) => {
        expect(serializeSource({ kind: "byKind", nodeKind }, noHandle)).toContain(
          `kind:${nodeKind}`,
        );
      }),
    );
  });

  it("byEdge always contains 'has:<edgeType>'", () => {
    fc.assert(
      fc.property(arbEdgeType(), arbDirection(), (edgeType, direction) => {
        expect(
          serializeSource({ kind: "byEdge", edgeType, direction }, noHandle),
        ).toContain(`has:${edgeType}`);
      }),
    );
  });

  it("byId with non-empty ids always contains entity: for every id", () => {
    fc.assert(
      fc.property(
        fc.array(fc.uuid(), { minLength: 1, maxLength: 4 }),
        (ids) => {
          const result = serializeSource({ kind: "byId", ids }, noHandle);
          for (const id of ids) {
            expect(result).toContain(`entity:${id}`);
          }
        },
      ),
    );
  });

  it("byQueryResult always contains '@'", () => {
    fc.assert(
      fc.property(arbHandle(), (handle) => {
        expect(
          serializeSource({ kind: "byQueryResult", queryId: `named:${handle}` }, noHandle),
        ).toContain("@");
      }),
    );
  });

  it("edgePattern always contains its arrow token", () => {
    fc.assert(
      fc.property(
        arbLeafSource(),
        arbDirection(),
        fc.option(arbEdgeType(), { nil: undefined }),
        (from, direction, edgeType) => {
          const arrow = serializeArrow(direction, edgeType ?? undefined);
          const result = serializeSource(
            { kind: "edgePattern", from, direction, edgeType: edgeType ?? undefined },
            noHandle,
          );
          expect(result).toContain(arrow);
        },
      ),
    );
  });

  it("serialized text tokenizes without throwing and produces ≥1 token", () => {
    fc.assert(
      fc.property(arbSource(), (source) => {
        const text = serializeSource(source, noHandle);
        expect(() => tokenize(text)).not.toThrow();
        expect(tokenize(text).length).toBeGreaterThan(0);
      }),
      { numRuns: 300 },
    );
  });

  it("pure function: same AST always produces the same string", () => {
    fc.assert(
      fc.property(arbSource(), (source) => {
        expect(serializeSource(source, noHandle)).toBe(
          serializeSource(source, noHandle),
        );
      }),
      { numRuns: 300 },
    );
  });
});

// ---------------------------------------------------------------------------
// serializeEffectors — property tests
// ---------------------------------------------------------------------------

describe("serializeEffectors — property tests", () => {
  it("never throws", () => {
    fc.assert(
      fc.property(
        fc.array(fc.oneof(arbNeighborsEffector(), arbFilterEffector()), {
          minLength: 0,
          maxLength: 4,
        }),
        (effectors) => {
          expect(() => serializeEffectors(effectors, noHandle)).not.toThrow();
        },
      ),
      { numRuns: 500 },
    );
  });

  it("neighbors(1, both) → contains '+1 neighbor' (singular, no dir suffix)", () => {
    fc.assert(
      fc.property(arbDirection(), (direction) => {
        const result = serializeEffectors(
          [{ kind: "neighbors", depth: 1, direction }],
          noHandle,
        );
        expect(result).toContain("+1 neighbor");
      }),
    );
  });

  it("neighbors(depth>1) → contains '+N neighbors' (plural)", () => {
    fc.assert(
      fc.property(fc.integer({ min: 2, max: 10 }), arbDirection(), (depth, direction) => {
        const result = serializeEffectors(
          [{ kind: "neighbors", depth, direction }],
          noHandle,
        );
        expect(result).toContain(`+${depth} neighbors`);
      }),
    );
  });

  it("direction=both → no direction suffix emitted", () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 5 }), (depth) => {
        const result = serializeEffectors(
          [{ kind: "neighbors", depth, direction: "both" }],
          noHandle,
        );
        // Trim trailing whitespace then check no direction suffix
        expect(result.trimEnd()).not.toMatch(/ (in|out|both)$/);
      }),
    );
  });

  it("direction=out → ' out' suffix present", () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 5 }), (depth) => {
        const result = serializeEffectors(
          [{ kind: "neighbors", depth, direction: "out" }],
          noHandle,
        );
        expect(result).toContain(" out");
      }),
    );
  });

  it("direction=in → ' in' suffix present", () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 5 }), (depth) => {
        const result = serializeEffectors(
          [{ kind: "neighbors", depth, direction: "in" }],
          noHandle,
        );
        expect(result).toContain(" in");
      }),
    );
  });
});
