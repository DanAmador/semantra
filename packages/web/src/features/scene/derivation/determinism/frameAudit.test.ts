import { beforeEach, describe, expect, it, vi } from "vitest";

import { completeBrain } from "./fixtures";
import {
  auditFrame,
  reportAuditViolations,
  resetAuditWarningThrottleForTests,
} from "./frameAudit";
import type { AssembledQuerySet } from "./frameOracle";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import type { BrainNodeAttributes } from "@/entities/brain/model/graphologyBrain";
import { useOntologyQueryStore } from "@/entities/ontology/store/ontologyQueryStore";
import { queryResultRegistry } from "@/entities/query/lib/queryResultRegistryStore";
import { byEdgeId, byId } from "@/entities/query/model/derivedQuery";
import { resultIdForNamedQuery } from "@/entities/query/model/namedQuery";
import type { ActionBinding, Query } from "@/entities/query/model/unifiedQuery";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useLabelStore } from "@/shared/store/labelStore";

const node = (label: string) => ({ label, active: true } as unknown as BrainNodeAttributes);

const hideQuery = (id: string, targetIds: string[]): AssembledQuerySet => {
  const query: Query = {
    id,
    handle: id,
    producer: { kind: "pipeline", source: byId(targetIds), effectors: [] },
  };
  const binding: ActionBinding = {
    queryId: id,
    action: "hide",
    enabled: true,
    origin: "user",
  };
  return { queries: [query], bindings: [binding] };
};

const emptySet: AssembledQuerySet = { queries: [], bindings: [] };

describe("frameAudit", () => {
  beforeEach(() => {
    useLabelStore.getState().clear();
    useNamedQueryStore.getState().setAll([]);
    useOntologyQueryStore.getState().setPruneOrphans(false);
    queryResultRegistry.clear();
    resetAuditWarningThrottleForTests();
  });

  it("green path: a query-painted attribute has a witness and is not reported", () => {
    const brain = createGraphologyBrain();
    brain.mutate.addNode("n1", node("N1"));
    // Simulate the paint: `hide` → active=false.
    brain.updateNodeAttributes("n1", { active: false });

    const violations = auditFrame(brain, hideQuery("q-hide", ["n1"]));

    expect(violations.some((v) => v.attr === "active" && v.id === "n1")).toBe(false);
    expect(violations).toEqual([]);
  });

  it("red path: an attribute painted with no query witness is reported", () => {
    const brain = createGraphologyBrain();
    brain.mutate.addNode("n2", node("N2"));
    // Manually set isHovered with NO hover query in the set.
    brain.updateNodeAttributes("n2", { isHovered: true });

    const violations = auditFrame(brain, emptySet);

    expect(violations).toContainEqual({ attr: "isHovered", kind: "node", id: "n2" });
  });

  it("hidden node with no hide witness is reported (traceability, §1.1)", () => {
    const brain = createGraphologyBrain();
    brain.mutate.addNode("n3", node("N3"));
    brain.updateNodeAttributes("n3", { active: false });

    const violations = auditFrame(brain, emptySet);

    expect(violations).toContainEqual({ attr: "active", kind: "node", id: "n3" });
  });

  it("pruned orphan hide is witnessed by the prune marker plus hidden incident edge", () => {
    // Usage witness (GR15): "hub" + "leaf" joined by one edge is exactly a
    // complete graph on 2 nodes — built via the seeded fixture instead of by
    // hand. Node ids become "0" (hub) / "1" (leaf); edge id is `e:0->1`.
    const brain = completeBrain(2);
    brain.updateEdgeAttributes("e:0->1", { active: false });
    brain.updateNodeAttributes("1", { active: false });
    useOntologyQueryStore.getState().setPruneOrphans(true);

    const query: Query = {
      id: "hide-edge",
      handle: "hide_edge",
      producer: { kind: "pipeline", source: byEdgeId(["e:0->1"]), effectors: [] },
    };
    const binding: ActionBinding = {
      queryId: "hide-edge",
      action: "hide",
      target: "edges",
      enabled: true,
      origin: "user",
    };

    const violations = auditFrame(brain, {
      queries: [...useNamedQueryStore.getState().queries, query],
      bindings: [binding],
    });

    expect(violations).toEqual([]);
  });

  it("SU11: a sink-painted set is witnessed through the seam (no false violation)", () => {
    // SU2 makes `evaluateTraversal` paint a sink's scored registry set; the
    // audit's witness enumeration is a SEPARATE hand-rolled loop that must mirror
    // the same producer dispatch or it flags a false unwitnessed-painter violation.
    const brain = createGraphologyBrain();
    brain.mutate.addNode("A", node("A"));
    brain.mutate.addNode("B", node("B"));

    const sink: Query = {
      id: "sink:semantic:audit",
      handle: "sinksemanticaudit",
      producer: {
        kind: "sink",
        text: "x",
        threshold01: 0.5,
        limit: 50,
        scope: "attached-scene",
      },
    };
    const binding: ActionBinding = {
      queryId: sink.id,
      action: "highlight",
      enabled: true,
      origin: "user",
    };
    // The SU1 scored record sits at the sink's canonical result id.
    queryResultRegistry.register({
      kind: "generator",
      resultId: resultIdForNamedQuery(sink),
      sourceId: "",
      nodeIds: new Set(["A", "B"]),
      scoreByNodeId: new Map([
        ["A", 0.9],
        ["B", 0.6],
      ]),
    });
    // Simulate SU2's paint of the sink set onto the frame.
    brain.updateNodeAttributes("A", { isHighlighted: true });
    brain.updateNodeAttributes("B", { isHighlighted: true });

    const violations = auditFrame(brain, {
      queries: [sink],
      bindings: [binding],
    });

    // Today FAILS: frameAudit.ts skips every non-pipeline producer, so A/B are
    // reported as unwitnessed-highlighted. Green once the audit consumes the seam.
    expect(violations).toEqual([]);
  });

  it("isActive with no select-action witness is reported", () => {
    const brain = createGraphologyBrain();
    brain.mutate.addNode("n4", node("N4"));
    brain.updateNodeAttributes("n4", { isActive: true });

    const violations = auditFrame(brain, emptySet);

    expect(violations).toContainEqual({ attr: "isActive", kind: "node", id: "n4" });
  });

  it("labels with no label-action witness are reported", () => {
    const brain = createGraphologyBrain();
    brain.mutate.addNode("n6", node("N6"));
    useLabelStore.getState().applyDiff(new Map([["n6", { text: "N6" }]]), new Set());

    const violations = auditFrame(brain, emptySet);

    // Labels are now a query-set output; an un-witnessed label is a real violation.
    expect(violations).toContainEqual({ attr: "label", kind: "node", id: "n6" });
  });

  it("throws in vitest/test mode", () => {
    const violations = [{ attr: "isHovered", kind: "node" as const, id: "n7" }];

    expect(() =>
      reportAuditViolations(violations, { dev: true, mode: "test" })
    ).toThrow("Frame determinism audit failed");
  });

  it("warns once per violation key in dev mode", () => {
    const warn = vi.fn();
    const violations = [{ attr: "isHovered", kind: "node" as const, id: "n8" }];

    reportAuditViolations(violations, { dev: true, mode: "development", warn });
    reportAuditViolations(violations, { dev: true, mode: "development", warn });

    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]?.[0]).toContain("node n8 isHovered");
  });

  it("does nothing outside dev mode", () => {
    const warn = vi.fn();
    const violations = [{ attr: "isHovered", kind: "node" as const, id: "n9" }];

    reportAuditViolations(violations, { dev: false, mode: "production", warn });

    expect(warn).not.toHaveBeenCalled();
  });
});
