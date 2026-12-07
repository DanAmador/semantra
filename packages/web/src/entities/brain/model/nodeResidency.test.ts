import { describe, expect, it } from "vitest";

import {
  classifyResidency,
  type NodeResidency,
  type ResidencyContext,
} from "@/entities/brain/model/nodeResidency";

describe("classifyResidency", () => {
  const cases: Array<{
    name: string;
    ctx: ResidencyContext;
    expected: NodeResidency;
  }> = [
    {
      name: "not in brain, no owner → absent",
      ctx: { inBrain: false, owningQueryIds: [], anyOwnerPending: false },
      expected: "absent",
    },
    {
      name: "not in brain, no owner, spurious pending flag → absent",
      ctx: { inBrain: false, owningQueryIds: [], anyOwnerPending: true },
      expected: "absent",
    },
    {
      name: "not in brain, settled owner (expected-missing) → absent",
      ctx: { inBrain: false, owningQueryIds: ["q1"], anyOwnerPending: false },
      expected: "absent",
    },
    {
      name: "not in brain, owner fetching → pending",
      ctx: { inBrain: false, owningQueryIds: ["q1"], anyOwnerPending: true },
      expected: "pending",
    },
    {
      name: "in brain, no owner → orphan (the violation)",
      ctx: { inBrain: true, owningQueryIds: [], anyOwnerPending: false },
      expected: "orphan",
    },
    {
      name: "in brain, no owner regardless of pending → orphan",
      ctx: { inBrain: true, owningQueryIds: [], anyOwnerPending: true },
      expected: "orphan",
    },
    {
      name: "in brain, settled owner → resident",
      ctx: { inBrain: true, owningQueryIds: ["q1"], anyOwnerPending: false },
      expected: "resident",
    },
    {
      name: "in brain, owner still running → pending",
      ctx: { inBrain: true, owningQueryIds: ["q1", "q2"], anyOwnerPending: true },
      expected: "pending",
    },
  ];

  for (const { name, ctx, expected } of cases) {
    it(name, () => {
      expect(classifyResidency("node-x", ctx)).toBe(expected);
    });
  }

  it("does not depend on the nodeId argument", () => {
    const ctx: ResidencyContext = {
      inBrain: true,
      owningQueryIds: [],
      anyOwnerPending: false,
    };
    expect(classifyResidency("a", ctx)).toBe(classifyResidency("b", ctx));
  });
});
