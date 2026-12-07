import { describe, expect, it } from "vitest";

import type { NamedQuery } from "./namedQuery";
import { effectiveLabelsEnabled } from "./queryLabelVisibility";
import { QUERY_FOLDER_ROLE } from "./queryOrigin";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { evaluateTraversal } from "@/features/scene/derivation/evaluateTraversal";

const pipeline = (id: string, overrides: Partial<NamedQuery> = {}): NamedQuery => ({
  id,
  handle: id,
  producer: { kind: "pipeline", source: { kind: "byId", ids: [] }, effectors: [] },
  ...overrides,
});

const folder = (
  id: string,
  children: NamedQuery[],
  overrides: Partial<NamedQuery> = {}
): NamedQuery => ({
  id,
  handle: id,
  role: QUERY_FOLDER_ROLE,
  producer: { kind: "compound", op: "union", children },
  ...overrides,
});

describe("effectiveLabelsEnabled", () => {
  it("is true by default (absent labelsEnabled, no ancestry)", () => {
    const q = pipeline("a");
    expect(effectiveLabelsEnabled("a", [q])).toBe(true);
  });

  it("is false when the query's own labelsEnabled is false", () => {
    const q = pipeline("a", { labelsEnabled: false });
    expect(effectiveLabelsEnabled("a", [q])).toBe(false);
  });

  it("is false when an explicit parentId ancestor is disabled", () => {
    const parent = pipeline("p", { labelsEnabled: false });
    const child = pipeline("c", { parentId: "p" });
    const queries = [parent, child];
    expect(effectiveLabelsEnabled("c", queries)).toBe(false);
  });

  it("re-enabling the parent restores the child's own (true) state", () => {
    const parentOff = pipeline("p", { labelsEnabled: false });
    const child = pipeline("c", { parentId: "p" });
    expect(effectiveLabelsEnabled("c", [parentOff, child])).toBe(false);

    const parentOn = pipeline("p", { labelsEnabled: true });
    expect(effectiveLabelsEnabled("c", [parentOn, child])).toBe(true);
  });

  it("a Query folder off hides child-stamped labels (folder membership counts as parent)", () => {
    const child = pipeline("c");
    const fld = folder("f", [child], { labelsEnabled: false });
    const queries = [fld, child];
    expect(effectiveLabelsEnabled("c", queries)).toBe(false);
  });

  it("re-enabling the Query folder restores the child's remembered own-state", () => {
    const child = pipeline("c", { labelsEnabled: true });
    const fldOff = folder("f", [child], { labelsEnabled: false });
    expect(effectiveLabelsEnabled("c", [fldOff, child])).toBe(false);

    const fldOn = folder("f", [child], { labelsEnabled: true });
    expect(effectiveLabelsEnabled("c", [fldOn, child])).toBe(true);
  });

  it("child's own labelsEnabled:false still hides labels even if the parent is enabled", () => {
    const parent = pipeline("p", { labelsEnabled: true });
    const child = pipeline("c", { parentId: "p", labelsEnabled: false });
    expect(effectiveLabelsEnabled("c", [parent, child])).toBe(false);
  });

  it("is cycle-safe on a parentId cycle and does not hang", () => {
    const a = pipeline("a", { parentId: "b" });
    const b = pipeline("b", { parentId: "a" });
    expect(() => effectiveLabelsEnabled("a", [a, b])).not.toThrow();
    // Neither query in the cycle explicitly disables labels, so it resolves true.
    expect(effectiveLabelsEnabled("a", [a, b])).toBe(true);
  });

  it("a cycle with a disabled member still terminates (own/first-hit state wins before the loop is detected)", () => {
    const a = pipeline("a", { parentId: "b", labelsEnabled: false });
    const b = pipeline("b", { parentId: "a" });
    expect(() => effectiveLabelsEnabled("a", [a, b])).not.toThrow();
    expect(effectiveLabelsEnabled("a", [a, b])).toBe(false);
  });

  it("grandparent chain: disabling the top ancestor hides a deep descendant", () => {
    const grandparent = pipeline("gp", { labelsEnabled: false });
    const parent = pipeline("p", { parentId: "gp" });
    const child = pipeline("c", { parentId: "p" });
    const queries = [grandparent, parent, child];
    expect(effectiveLabelsEnabled("c", queries)).toBe(false);
  });

  it("unrelated disabled query does not affect an unconnected query", () => {
    const other = pipeline("other", { labelsEnabled: false });
    const q = pipeline("q");
    expect(effectiveLabelsEnabled("q", [other, q])).toBe(true);
  });

  it("missing queryId (not found) resolves to true (no ancestors to disable it)", () => {
    const q = pipeline("q");
    expect(effectiveLabelsEnabled("missing", [q])).toBe(true);
  });
});

describe("effectiveLabelsEnabled gating composed with evaluateTraversal (the useDerivationSync input-side gate)", () => {
  const seedBrain = () => {
    const brain = createGraphologyBrain();
    brain.mutate.addNode("n1", { id: "n1", label: "N1", type: "Thing", active: true });
    return brain;
  };

  const labelQuery = (id: string, overrides: Partial<NamedQuery> = {}): NamedQuery => ({
    id,
    handle: id,
    producer: { kind: "pipeline", source: { kind: "byId", ids: ["n1"] }, effectors: [] },
    action: "label",
    enabled: true,
    ...overrides,
  });

  const gateBindings = (queries: NamedQuery[]) => {
    const bindings = queries
      .filter((q) => q.action !== undefined)
      .map((q) => ({
        queryId: q.id,
        action: q.action!,
        enabled: q.enabled !== false,
        origin: q.origin ?? ("user" as const),
        transient: q.transient,
        params: q.params,
      }));
    return bindings.filter(
      (b) => b.action !== "label" || effectiveLabelsEnabled(b.queryId, queries)
    );
  };

  it("two queries label the same node and one is disabled via a Query folder → the label survives (union composes)", () => {
    const brain = seedBrain();
    const qa = labelQuery("qa");
    const qbChild = labelQuery("qb", { parentId: "fld" });
    const fld = {
      id: "fld",
      handle: "fld",
      role: QUERY_FOLDER_ROLE,
      producer: { kind: "compound" as const, op: "union" as const, children: [qbChild] },
      labelsEnabled: false,
    };
    const queries = [qa, qbChild, fld];

    const result = evaluateTraversal(brain, gateBindings(queries), queries);
    expect(result.labeledNodeIds.has("n1")).toBe(true);
  });

  it("a Query folder off hides child-stamped labels; re-enabling restores them in one publish", () => {
    const brain = seedBrain();
    const child = labelQuery("c", { parentId: "fld" });
    const fldOff = {
      id: "fld",
      handle: "fld",
      role: QUERY_FOLDER_ROLE,
      producer: { kind: "compound" as const, op: "union" as const, children: [child] },
      labelsEnabled: false,
    };

    const offQueries = [fldOff, child];
    const offResult = evaluateTraversal(brain, gateBindings(offQueries), offQueries);
    expect(offResult.labeledNodeIds.has("n1")).toBe(false);

    const fldOn = { ...fldOff, labelsEnabled: true };
    const onQueries = [fldOn, child];
    const onResult = evaluateTraversal(brain, gateBindings(onQueries), onQueries);
    expect(onResult.labeledNodeIds.has("n1")).toBe(true);
  });

  it("a parentId cycle in the query set does not hang evaluateTraversal", () => {
    const brain = seedBrain();
    const a = labelQuery("a", { parentId: "b" });
    const b = labelQuery("b", { parentId: "a" });
    const queries = [a, b];
    expect(() => evaluateTraversal(brain, gateBindings(queries), queries)).not.toThrow();
  });
});
