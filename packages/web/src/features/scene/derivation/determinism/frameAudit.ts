/**
 * Traceability check: every derived visual bit on the painted frame must have
 * a `(queryId, action)` witness in the enumerable query set. Unwitnessed
 * attributes are reported as violations (test failures / dev-mode warnings).
 */
import type { AssembledQuerySet } from "./frameOracle";

import type { GraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { selectPruneOrphans } from "@/entities/ontology/store/ontologyQueryStore";
import { foldKeepsNode, withHubs } from "@/features/scene/derivation/fold/foldSync";
import { resolveProducerTargets } from "@/features/scene/derivation/resolveProducerTargets";
import { getTransientQueries } from "@/features/scene/derivation/systemQueries";
import { isEntityActive } from "@/shared/lib/graphAttrHelpers";
import { useLabelStore } from "@/shared/store/labelStore";


export interface AuditViolation {
  /** The painter attribute (or `"label"`) that has no query witness. */
  attr: string;
  kind: "node" | "edge";
  id: string;
}

const ATTR_FOR_ACTION: Record<string, { attr: string; value: boolean } | undefined> = {
  hide: { attr: "active", value: false },
  dim: { attr: "isDimmed", value: true },
  highlight: { attr: "isHighlighted", value: true },
  hover: { attr: "isHovered", value: true },
  preview: { attr: "isPreviewed", value: true },
  select: { attr: "isActive", value: true },
};

interface Witnesses {
  node: Record<string, Set<string>>;
  edge: Record<string, Set<string>>;
}

const emptyWitnesses = (): Witnesses => ({
  node: {
    active: new Set(),
    isDimmed: new Set(),
    isHighlighted: new Set(),
    isHovered: new Set(),
    isPreviewed: new Set(),
    isActive: new Set(),
    label: new Set(),
  },
  edge: {
    active: new Set(),
    isDimmed: new Set(),
    isHighlighted: new Set(),
    isHovered: new Set(),
    isPreviewed: new Set(),
    isActive: new Set(),
    label: new Set(),
  },
});

/**
 * Report every painted attribute with no `(queryId, action)` witness in the
 * assembled query set. `active === false` (hidden), `isDimmed`, `isHighlighted`,
 * `isHovered`, `isPreviewed`, `isActive`, and labels must each trace to a binding.
 */
export const auditFrame = (
  brain: GraphologyBrain,
  querySet: AssembledQuerySet
): AuditViolation[] => {
  // Enumerate witnesses through the transient-query registry as well as the
  // passed persisted set, so new registry entries are picked up automatically.
  // Entries the caller already folded in are deduped by the witness Sets.
  const transient = getTransientQueries(brain);
  const allQueries = [...querySet.queries, ...transient.map((t) => t.query)];
  const allBindings = [...querySet.bindings, ...transient.map((t) => t.binding)];
  const queryMap = new Map(allQueries.map((q) => [q.id, q]));
  const pruneOrphans = selectPruneOrphans(allQueries);
  const w = emptyWitnesses();

  for (const binding of allBindings) {
    if (binding.enabled === false) continue;
    const query = queryMap.get(binding.queryId);
    if (!query) continue;
    // Producer-kind dispatch goes through the same seam derivation uses, so the
    // audit witnesses exactly what `evaluateTraversal` paints. `null` → skip.
    const targets = resolveProducerTargets(brain, query);
    if (!targets) continue;

    if (binding.action === "label") {
      for (const id of targets.nodes) w.node.label.add(id);
      for (const key of targets.edges) w.edge.label.add(key);
      continue;
    }
    // `hover`/`preview`/`select` fold both node and edge results unconditionally
    // (evaluateTraversal ignores `binding.target` for them), so the audit must
    // witness both or an edge-sourced hit reads as a false violation.
    if (binding.action === "hover" || binding.action === "preview" || binding.action === "select") {
      const attr = ATTR_FOR_ACTION[binding.action]!.attr;
      for (const id of targets.nodes) w.node[attr]!.add(id);
      for (const key of targets.edges) w.edge[attr]!.add(key);
      continue;
    }
    const mapping = ATTR_FOR_ACTION[binding.action];
    if (!mapping) continue; // attract/expand — not a painter-boundary attribute
    const target = binding.target ?? "nodes";
    if (target === "nodes" || target === "both") {
      for (const id of targets.nodes) w.node[mapping.attr]!.add(id);
    }
    if (target === "edges" || target === "both") {
      for (const key of targets.edges) w.edge[mapping.attr]!.add(key);
    }
  }

  // A hidden member's hovered, selected and label state lights the hub that stands for it
  // (`withHubs`), so the hub's flags are witnessed by the member's binding.
  for (const attr of ["isHovered", "isActive", "label"] as const) {
    w.node[attr] = withHubs(brain, w.node[attr]!);
  }

  const violations: AuditViolation[] = [];

  brain.graph.forEachNode((id, attributes) => {
    const active = isEntityActive(attributes);
    if (
      active === false &&
      !w.node.active!.has(id) &&
      !isPrunedNodeWitnessed(brain, id, w.node.active!, w.edge.active!, pruneOrphans)
    ) {
      violations.push({ attr: "active", kind: "node", id });
    }
    if (brain.graph.getNodeAttribute(id, "isDimmed") === true && !w.node.isDimmed!.has(id)) {
      violations.push({ attr: "isDimmed", kind: "node", id });
    }
    if (
      brain.graph.getNodeAttribute(id, "isHighlighted") === true &&
      !w.node.isHighlighted!.has(id)
    ) {
      violations.push({ attr: "isHighlighted", kind: "node", id });
    }
    if (brain.graph.getNodeAttribute(id, "isHovered") === true && !w.node.isHovered!.has(id)) {
      violations.push({ attr: "isHovered", kind: "node", id });
    }
    if (
      brain.graph.getNodeAttribute(id, "isPreviewed") === true &&
      !w.node.isPreviewed!.has(id)
    ) {
      violations.push({ attr: "isPreviewed", kind: "node", id });
    }
    // isActive is witnessed by `system:selection-active`'s `select` binding.
    if (brain.graph.getNodeAttribute(id, "isActive") === true && !w.node.isActive!.has(id)) {
      violations.push({ attr: "isActive", kind: "node", id });
    }
  });

  brain.graph.forEachEdge((key) => {
    if (brain.graph.getEdgeAttribute(key, "isDimmed") === true && !w.edge.isDimmed!.has(key)) {
      violations.push({ attr: "isDimmed", kind: "edge", id: key });
    }
    if (
      brain.graph.getEdgeAttribute(key, "isHighlighted") === true &&
      !w.edge.isHighlighted!.has(key)
    ) {
      violations.push({ attr: "isHighlighted", kind: "edge", id: key });
    }
    if (brain.graph.getEdgeAttribute(key, "isHovered") === true && !w.edge.isHovered!.has(key)) {
      violations.push({ attr: "isHovered", kind: "edge", id: key });
    }
    if (
      brain.graph.getEdgeAttribute(key, "isPreviewed") === true &&
      !w.edge.isPreviewed!.has(key)
    ) {
      violations.push({ attr: "isPreviewed", kind: "edge", id: key });
    }
    if (brain.graph.getEdgeAttribute(key, "isActive") === true && !w.edge.isActive!.has(key)) {
      violations.push({ attr: "isActive", kind: "edge", id: key });
    }
  });

  // Every rendered label must trace to a `label`-action witness.
  for (const id of useLabelStore.getState().labels.keys()) {
    if (!w.node.label!.has(id)) {
      violations.push({ attr: "label", kind: "node", id });
    }
  }

  return violations;
};

const isPrunedNodeWitnessed = (
  brain: GraphologyBrain,
  nodeId: string,
  hiddenNodeWitnesses: Set<string>,
  hiddenEdgeWitnesses: Set<string>,
  pruneOrphans: boolean
): boolean => {
  if (!pruneOrphans || hiddenNodeWitnesses.has(nodeId)) return false;
  // A fold keeps a hub, and a node a fold link ends at, out of the orphans.
  if (foldKeepsNode(brain, nodeId)) return false;
  const incident = brain.graph.edges(nodeId);
  if (incident.length === 0) return false;
  return incident.every((edgeKey) => {
    if (hiddenEdgeWitnesses.has(edgeKey)) return true;
    const [source, target] = brain.graph.extremities(edgeKey);
    return hiddenNodeWitnesses.has(source) || hiddenNodeWitnesses.has(target);
  });
};

const warnedAuditKeys = new Set<string>();

const violationKey = (violation: AuditViolation): string =>
  `${violation.kind}:${violation.id}:${violation.attr}`;

const formatAuditViolation = (violation: AuditViolation): string =>
  `[determinism] unwitnessed painter input: ${violation.kind} ${violation.id} ${violation.attr}`;

export interface AuditReportOptions {
  dev?: boolean;
  mode?: string;
  warn?: (message: string, violation: AuditViolation) => void;
}

/**
 * Promote audit violations into runtime feedback. In vitest/test mode, throw so
 * no side-channel can pass CI. In dev mode, warn once per attribute+id.
 */
export const reportAuditViolations = (
  violations: AuditViolation[],
  options: AuditReportOptions = {}
): void => {
  if (violations.length === 0) return;

  const mode = options.mode ?? import.meta.env.MODE;
  if (mode === "test" || mode === "vitest") {
    throw new Error(
      [
        "Frame determinism audit failed:",
        ...violations.map((v) => `- ${v.kind} ${v.id} ${v.attr}`),
      ].join("\n")
    );
  }

  const dev = options.dev ?? import.meta.env.DEV;
  if (!dev) return;

  const warn = options.warn ?? console.warn;
  for (const violation of violations) {
    const key = violationKey(violation);
    if (warnedAuditKeys.has(key)) continue;
    warnedAuditKeys.add(key);
    warn(formatAuditViolation(violation), violation);
  }
};

export const resetAuditWarningThrottleForTests = (): void => {
  warnedAuditKeys.clear();
};
