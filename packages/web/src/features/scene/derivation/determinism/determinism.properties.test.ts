// @vitest-environment jsdom
/**
 * Graph-state determinism executable spec.
 *
 * Invariant: `RenderedState(t) = Π(Topology(t), QuerySet(t))` where `Π` is a pure,
 * total, order-independent-in-inputs function (order *inside* QuerySet is part
 * of the input — the cascade — but the *arrival order of writes* that produced
 * Topology/QuerySet must not matter). RenderedState covers every node/edge
 * visual attribute (`active`, `isActive`, `isHovered`, `isPreviewed`,
 * `isDimmed`, `isHighlighted`, opacity/emissive/state) **and the complete
 * label set** (which node shows a text label, and why).
 *
 * The invariant boundary (where "100%" is defined): the property-tested layer
 * is the **painter inputs** — brain attributes + `labelStore.labels`.
 * Everything past that boundary (`visualStateReducer`, `AttributeAccumulator`
 * lerps, `LabelInjector`'s GPU-slot/projection gates) is render plumbing that is
 * a pure function of painter inputs by construction, covered by its existing
 * unit tests, and requires a canvas to test end-to-end. "Fully deterministic" =
 * painter-input layer 100% property-clean + render plumbing reading nothing
 * else (audited, §5.3).
 *
 * The harness drives the REAL stores/brain/reconcilers (`interactionOps`), never
 * the pure helpers — the §2 lesson. See `frameOracle.ts` for the oracle discipline.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { auditFrame } from "./frameAudit";
import {
  assembleQuerySet,
  captureActualFrame,
  deriveExpectedFrame,
  type Frame,
} from "./frameOracle";
import {
  brain,
  captureInputState,
  flush,
  generateOps,
  mountHarness,
  mulberry32,
  resetWorld,
  restoreInputState,
  runOps,
  shuffle,
  unmountHarness,
} from "./interactionOps";

import { useHoverStore } from "@/entities/brain/store/hoverStore";
import { isSerializableQuery } from "@/entities/query/model/queryOrigin";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { SELECTION_SINGLETON_ID } from "@/features/interaction/state/selectionLayerCommands";
import { useSelectionStore } from "@/features/interaction/state/selectionStore";
import * as systemQueries from "@/features/scene/derivation/systemQueries";
import { useLabelStore } from "@/shared/store/labelStore";
import { useViewportControlsStore } from "@/shared/store/viewportControlsStore";

beforeAll(() => mountHarness());
afterAll(() => unmountHarness());

// ── frame comparison ──────────────────────────────────────────────────────────
const frameToPlain = (f: Frame) => ({
  nodes: [...f.nodeAttrs.entries()].sort(([a], [b]) => a.localeCompare(b)),
  edges: [...f.edgeAttrs.entries()].sort(([a], [b]) => a.localeCompare(b)),
  labels: [...f.labelNodeIds].sort(),
});

const expectedFrame = (): Frame => {
  const qs = assembleQuerySet(brain());
  return deriveExpectedFrame(brain(), qs.queries, qs.bindings);
};

// Seed budgets (Z1): full op vocabulary, tuned to keep this file under 5 s.
const P1_SEEDS = 86;
const P3_SEEDS = 43;
const P4_SEEDS = 22;
const P13_SEEDS = 86;
const OP_COUNT = 40;

// ── P1 — painter inputs == oracle (§1 core) ───────────────────────────────────
describe("P1 painter inputs equal the cache-free oracle after any op sequence", () => {
  it("holds across seeded op sequences", async () => {
    for (let seed = 1; seed <= P1_SEEDS; seed += 1) {
      await resetWorld();
      await runOps(generateOps(mulberry32(seed), OP_COUNT));

      const actual = frameToPlain(captureActualFrame(brain()));
      const expected = frameToPlain(expectedFrame());
      expect(actual, `seed ${seed}`).toEqual(expected);
    }
  });
});

// ── P2 — hover labels post-mount nodes; hoverEnd clears (G1, L1 regression) ────
describe("P2 hover labels a post-mount node and hoverEnd unlabels it", () => {
  it("labels appear on hover and clear on hoverEnd unless another query labels", async () => {
    await resetWorld();
    // Every node here is added AFTER the reconciler mounted (the §2 seam).
    await runOps([{ k: "addNode", id: "n0" }]);
    await runOps([{ k: "hover", id: "n0" }]);
    expect(useLabelStore.getState().labels.has("n0")).toBe(true);

    await runOps([{ k: "hoverEnd" }]);
    expect(useLabelStore.getState().labels.has("n0")).toBe(false);

    // A persisted label query keeps the label through hoverEnd.
    await runOps([
      { k: "addNode", id: "n1" },
      { k: "toggleLabel", id: "n1" },
      { k: "hover", id: "n1" },
    ]);
    expect(useLabelStore.getState().labels.has("n1")).toBe(true);
    await runOps([{ k: "hoverEnd" }]);
    expect(useLabelStore.getState().labels.has("n1")).toBe(true);
  });
});

// ── L2 — label lifetime follows live membership, not a private mirror (G1) ────
describe("L2 dropping a labeled node evicts its label; re-adding relabels", () => {
  it("label lifetime tracks live graph membership through drop/re-add", async () => {
    await resetWorld();
    await runOps([
      { k: "addNode", id: "n0" },
      { k: "toggleLabel", id: "n0" }, // persisted `label` query targets n0
    ]);
    expect(useLabelStore.getState().labels.has("n0")).toBe(true);

    await runOps([{ k: "dropNode", id: "n0" }]);
    expect(useLabelStore.getState().labels.has("n0")).toBe(false);

    // The byId([n0]) label query still exists; re-adding the node relabels it.
    await runOps([{ k: "addNode", id: "n0" }]);
    expect(useLabelStore.getState().labels.has("n0")).toBe(true);
  });
});

// ── P3 — convergence: same final (Topology, QuerySet) ⇒ identical frame (§1.2) ─
describe("P3 two histories reaching the same final state render the same frame", () => {
  it("is order-independent in arrival (convergence)", async () => {
    for (let seed = 1; seed <= P3_SEEDS; seed += 1) {
      const ops = generateOps(mulberry32(seed), OP_COUNT);

      await resetWorld();
      await runOps(ops);
      const finalState = captureInputState();
      const frameA = frameToPlain(captureActualFrame(brain()));

      await resetWorld();
      await runOps(shuffle(ops, mulberry32(seed * 7 + 3)));
      // Pin the final inputs to A's end state, then compare.
      await restoreInputState(finalState);
      const frameB = frameToPlain(captureActualFrame(brain()));

      expect(frameB, `seed ${seed}`).toEqual(frameA);
    }
  });
});

// ── P4 — redundant recompute with unchanged inputs ⇒ zero writes (G10) ─────────
describe("P4 a redundant recompute with unchanged inputs writes nothing", () => {
  it("is idempotent (diff-guarded painters)", async () => {
    for (let seed = 1; seed <= P4_SEEDS; seed += 1) {
      await resetWorld();
      await runOps(generateOps(mulberry32(seed), OP_COUNT));

      const b = brain();
      const nSpy = vi.spyOn(b, "updateNodeAttributes");
      const eSpy = vi.spyOn(b, "updateEdgeAttributes");
      const labelsBefore = new Map(useLabelStore.getState().labels);

      // Force a redundant derivation with byte-identical inputs (new store object
      // ref, same Set refs → derivation re-runs, label reconciler stays put).
      await act_setStateNoop();
      await flush();

      expect(nSpy, `seed ${seed} node writes`).not.toHaveBeenCalled();
      expect(eSpy, `seed ${seed} edge writes`).not.toHaveBeenCalled();
      expect(useLabelStore.getState().labels).toEqual(labelsBefore);

      nSpy.mockRestore();
      eSpy.mockRestore();
    }
  });
});

const act_setStateNoop = async () => {
  // Notify hover subscribers without changing the hovered set (same Set refs).
  useHoverStore.setState((s) => ({ ...s }));
};

// ── P13 — audit violations must be zero (§1.4) ───────────────────────────────
describe("P13 every painted attribute has a query witness", () => {
  it("holds across seeded op sequences", async () => {
    for (let seed = 1; seed <= P13_SEEDS; seed += 1) {
      await resetWorld();
      await runOps(generateOps(mulberry32(seed), OP_COUNT));

      const violations = auditFrame(brain(), assembleQuerySet(brain()));
      expect(violations, `seed ${seed}`).toEqual([]);
    }
  });
});

// ── P5 (flipped by S2): reload reproducibility (§1.3) ─────────────────────────
describe("P5 clearing transient inputs leaves a frame reproducible from the query set", () => {
  it(
    "a clicked selection's isActive survives an ephemeral-store reload",
    async () => {
      await resetWorld();
      await runOps([
        { k: "addNode", id: "n0" },
        { k: "select", id: "n0", mode: "replace" }, // stamps persisted singleton + store
      ]);
      const before = captureActualFrame(brain()).nodeAttrs.get("n0")?.isActive;
      expect(before).toBe(true);

      // Simulate reload: every ephemeral store resets; only persisted queries
      // (the selection singleton) survive. isActive must be reconstructible from it.
      const sel = useSelectionStore.getState();
      await act_reload(async () => {
        useHoverStore.getState().clearHovered();
        sel.clear("all");
        sel.setInspectedNodeId(null);
        sel.clearDragNodes();
      });
      await flush();

      const after = captureActualFrame(brain()).nodeAttrs.get("n0")?.isActive;
      expect(after).toBe(true); // FAILS today: isActive was store-only (→ S2)
    }
  );
});

const act_reload = async (fn: () => Promise<void>) => {
  await fn();
};

// ── P6 (flipped by S2): every isActive has a query witness (G2) ───────────────
describe("P6 every isActive node has a query witness in the enumerable set", () => {
  it(
    "isActive is witnessed by system:selection-active",
    async () => {
      await resetWorld();
      await runOps([
        { k: "addNode", id: "n0" },
        { k: "select", id: "n0", mode: "replace" },
      ]);
      const isActiveViolations = auditFrame(brain(), assembleQuerySet(brain())).filter(
        (v) => v.attr === "isActive"
      );
      expect(isActiveViolations).toEqual([]); // FAILS today (no isActive witness)
    }
  );
});

// ── P7 (flipped by S1): selection singleton mirrors the store on ANY write (G2) ─
describe("P7 the selection singleton always mirrors the store's clicked set", () => {
  it(
    "any selection write (incl. path-gesture) keeps singleton ids == store clicked set",
    async () => {
      await resetWorld();
      await runOps([
        { k: "addNode", id: "n0" },
        { k: "addNode", id: "n1" },
        { k: "select", id: "n1", mode: "replace" }, // singleton=[n1], store={n1}
        { k: "pathStart", id: "n1" },
        { k: "pathCommit", id: "n0" }, // store-only add n0 (PathGestureHandler:85)
      ]);

      const singleton = useNamedQueryStore
        .getState()
        .queries.find((q) => q.id === SELECTION_SINGLETON_ID);
      const singletonIds = new Set(
        singleton?.producer.kind === "pipeline" &&
          singleton.producer.source.kind === "byId"
          ? singleton.producer.source.ids
          : []
      );
      const storeClicked = new Set(useSelectionStore.getState().nodes);
      expect(singletonIds).toEqual(storeClicked); // FAILS today: {n1} vs {n1,n0}
    }
  );
});

// ── P8 (flipped by L3): every labeled node has a label-action witness (G8) ────
describe("P8 every labeled node has a label-action query witness", () => {
  it("incidental hover labels are witnessed by system:hover-label", async () => {
    await resetWorld();
    await runOps([
      { k: "addNode", id: "n0" },
      { k: "hover", id: "n0" }, // now a system:hover-label query, not a raw cause
    ]);
    expect(useLabelStore.getState().labels.has("n0")).toBe(true);
    const labelViolations = auditFrame(brain(), assembleQuerySet(brain())).filter(
      (v) => v.attr === "label"
    );
    expect(labelViolations).toEqual([]);
  });

  it("a hovered-then-selected node keeps two query witnesses, not an opaque cause swap (§2)", async () => {
    await resetWorld();
    await runOps([
      { k: "addNode", id: "n0" },
      { k: "hover", id: "n0" },
      { k: "select", id: "n0", mode: "replace" },
    ]);
    expect(useLabelStore.getState().labels.has("n0")).toBe(true);

    const qs = assembleQuerySet(brain());
    const labelWitnesses = new Set(
      qs.bindings.filter((b) => b.action === "label").map((b) => b.queryId)
    );
    expect(labelWitnesses.has("system:hover-label")).toBe(true);
    // S2 folded the interim system:selection-label into the one selection query.
    expect(labelWitnesses.has("system:selection-active")).toBe(true);
    expect(
      auditFrame(brain(), qs).filter((v) => v.attr === "label")
    ).toEqual([]);
  });
});

// ── P9 (flipped by R1): the transient query set is enumerable (G5) ────────────
describe("P9 getTransientQueries() is the enumerable, fixed-order transient set", () => {
  it("has stable system ids in fixed order and is excluded from serialization", async () => {
    await resetWorld();
    expect(systemQueries.getTransientQueries(brain())).toEqual([]);

    await runOps([
      { k: "addNode", id: "n0" },
      { k: "hover", id: "n0" },
    ]);
    const ids = systemQueries.getTransientQueries(brain()).map((e) => e.query.id);
    // Style entry + its label entry, style always ahead of label (fixed order).
    expect(ids).toContain("system:hover");
    expect(ids).toContain("system:hover-label");
    expect(ids.indexOf("system:hover")).toBeLessThan(
      ids.indexOf("system:hover-label")
    );

    await runOps([{ k: "setPreview", ids: ["n0"] }]);
    const withPreview = systemQueries.getTransientQueries(brain()).map((e) => e.query.id);
    // Preview style entry appears after hover style, before the label entries.
    expect(withPreview.indexOf("system:hover")).toBeLessThan(
      withPreview.indexOf("system:preview")
    );
    expect(withPreview.indexOf("system:preview")).toBeLessThan(
      withPreview.indexOf("system:hover-label")
    );

    // Transient system queries are never persisted (D17-compatible, §4.1).
    for (const entry of systemQueries.getTransientQueries(brain())) {
      expect(entry.query.id.startsWith("system:")).toBe(true);
      expect(isSerializableQuery(entry.query)).toBe(false);
      expect(entry.binding.origin).toBe("system");
      expect(entry.binding.transient).toBe(true);
    }
  });
});

// ── P10 (flipped by F1): projection focus is a query in the main pass (G3) ─────
describe("P10 an active projection is witnessed by a system:projection query", () => {
  it(
    "an active projection contributes a system:projection query to the set",
    async () => {
      await resetWorld();
      await runOps([
        { k: "addNode", id: "n0" },
        { k: "projectionOn", ids: ["n0"] },
      ]);
      const hasProjectionQuery = assembleQuerySet(brain()).queries.some((q) =>
        q.id.startsWith("system:projection")
      );
      expect(hasProjectionQuery).toBe(true); // FAILS today (no such query)
    }
  );
});

// ── P11 (flipped by P1): path-gesture styling is a query (G4) ─────────────────
describe("P11 an active path gesture is witnessed by system:path-gesture", () => {
  it(
    "an active path gesture contributes a system:path-gesture query to the set",
    async () => {
      await resetWorld();
      await runOps([
        { k: "addNode", id: "n0" },
        { k: "addNode", id: "n1" },
        { k: "pathStart", id: "n0" },
      ]);
      const hasPathQuery = assembleQuerySet(brain()).queries.some(
        (q) => q.id === "system:path-gesture"
      );
      expect(hasPathQuery).toBe(true); // FAILS today (no such query)
    }
  );
});

// ── P12 (G6): hover edges from the query, not a stale store ───────────────────
// G6 removed HoverHandler.ts's imperative `hoveredEdgeKeys` snapshot (§4.2) — the
// hover-edge highlight is painted solely from `system:hover`'s `edgePattern`
// (evaluateTraversal → useDerivationSync → applyBooleanEdgeAttribute("isHovered")).
// This asserts the real invariant against a consumer (the brain's edge attribute),
// not the harness-only hoverStore copy the old test compared.
describe("P12 hover-adjacent edge set equals the query-derived set", () => {
  it(
    "hovering a node paints its incident edges isHovered from the query, independent of hoverStore.hoveredEdgeKeys",
    async () => {
      useViewportControlsStore.getState().setHoverHighlightDirection("both");
      await resetWorld();
      await runOps([
        { k: "addNode", id: "n0" },
        { k: "addNode", id: "n1" },
        { k: "addEdge", id: "e:n0->n1", s: "n0", t: "n1" },
        { k: "hover", id: "n0" },
      ]);

      // The query path paints the incident edge's isHovered attribute…
      expect(brain().graph.getEdgeAttribute("e:n0->n1", "isHovered")).toBe(true);

      // …even though the imperative hoverStore edge-key copy is never populated
      // by node-hover (proving the paint does not depend on the store copy).
      const storeEdges = useHoverStore.getState().hoveredEdgeKeys;
      expect(storeEdges.size).toBe(0);
    }
  );
});
