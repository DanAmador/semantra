// Runs from source: `cd packages/web && npx vitest run --root ../core test`.
// eslint-disable-next-line import/no-unresolved -- packages/web runs these tests and has vitest
import { describe, expect, it } from "vitest";

import {
  PlanRequestSchema,
  PlanSchema,
  PlanTurnSchema,
  type SceneDigest,
} from "../../src/api/queryPlanSchemas.js";

const digest: SceneDigest = {
  datasets: [{ id: "ds1", name: "monorepo" }],
  kinds: [{ name: "Release", count: 105 }],
  edgeTypes: [{ name: "released_in", count: 5000 }],
  fields: [{ name: "releaseOrder", kinds: ["Release"], count: 105, type: "number", min: "1", max: "105", distinct: 105 }],
  groupings: [],
  queries: [],
  timelines: [],
  selected: 0,
};

describe("query plan schemas", () => {
  it("takes a first turn with a prompt and a later one with a continuation", () => {
    expect(PlanRequestSchema.safeParse({ prompt: "grow by release", digest }).success).toBe(true);
    expect(
      PlanRequestSchema.safeParse({ continuation: "c1", digest, lookups: [{ id: "a", nodes: [] }] }).success
    ).toBe(true);
  });

  it("refuses a turn with neither a prompt nor a continuation", () => {
    expect(PlanRequestSchema.safeParse({ digest }).success).toBe(false);
  });

  it("reads a plan with nested selectors and fills its lists", () => {
    const plan = PlanSchema.parse({
      label: "Closed issues",
      explanation: "Hides closed issues.",
      steps: [
        {
          step: "effect",
          verb: "hide",
          target: {
            op: "and",
            of: [
              { op: "kind", kind: "Issue" },
              { op: "where", field: "state", cmp: "=", value: "closed" },
            ],
          },
        },
      ],
    });
    expect(plan.unresolved).toEqual([]);
    expect(plan.steps[0]?.target?.of).toHaveLength(2);
  });

  it("refuses an unknown selector op", () => {
    expect(
      PlanSchema.safeParse({
        label: "x",
        explanation: "",
        steps: [{ step: "effect", verb: "hide", target: { op: "everything" } }],
      }).success
    ).toBe(false);
  });

  it("tells a plan turn from a lookup turn", () => {
    const lookup = PlanTurnSchema.parse({
      kind: "lookup",
      continuation: "c",
      status: "Looking up people",
      requests: [{ id: "1", tool: "find_nodes", text: "dan", limit: 5 }],
    });
    expect(lookup.kind).toBe("lookup");
  });
});
