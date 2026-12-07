// @vitest-environment jsdom
/**
 * Query → graph-state test for the Links-panel "hide link type" toggle.
 *
 * Hiding an edge type must hide only edges OF THAT TYPE — a hub node with other
 * edges must survive. The bug (aircraft vanished when hiding "subclass of") was
 * `selectActionBindings` dropping the `target: "edges"` field, so the `byEdge`
 * hide fell back to `target: "nodes"` and hid the endpoint nodes. This exercises
 * the real derivation through the mounted reconcilers.
 */
import { act } from "@testing-library/react";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { brain, flush, mountHarness, resetWorld, unmountHarness } from "./interactionOps";

import type {
  BrainLinkAttributes,
  BrainNodeAttributes,
} from "@/entities/brain/model/graphologyBrain";
import {
  PRUNE_ORPHANS_QUERY_ID,
  selectPruneOrphans,
  useOntologyQueryStore,
} from "@/entities/ontology/store/ontologyQueryStore";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { isEntityActive } from "@/shared/lib/graphAttrHelpers";

beforeAll(() => mountHarness());
afterAll(() => {
  useOntologyQueryStore.getState().setPruneOrphans(false);
  unmountHarness();
});

const addNode = (id: string) =>
  brain().mutate.addNode(id, { label: id, active: true } as unknown as BrainNodeAttributes);
const addEdge = (key: string, s: string, t: string, type: string) =>
  brain().mutate.addEdge(key, s, t, { type, active: true } as unknown as BrainLinkAttributes);
const nodeActive = (id: string) => isEntityActive(brain().graph.getNodeAttributes(id));
const edgeActive = (key: string) => isEntityActive(brain().graph.getEdgeAttributes(key));

describe("hiding a link type (Links panel) → graph state", () => {
  beforeEach(async () => {
    useOntologyQueryStore.getState().setPruneOrphans(false);
    await resetWorld();
  });

  it("hides only that type's edges; a hub with other edges stays active", async () => {
    await act(async () => {
      addNode("aircraft");
      addNode("L1");
      addNode("L2");
      addNode("S");
      addEdge("a-L1", "aircraft", "L1", "list");
      addEdge("a-L2", "aircraft", "L2", "list");
      addEdge("a-S", "aircraft", "S", "subclass"); // the one "subclass of" edge
    });
    await flush();

    await act(async () => {
      // "Hide subclass of" — the exact Links-panel command.
      useOntologyQueryStore.getState().setLinkKindActive("subclass", false);
    });
    await flush();

    // The subclass edge is hidden…
    expect(edgeActive("a-S")).toBe(false);
    // …but the hub and its other-type edges MUST survive (aircraft vanished bug).
    expect(nodeActive("aircraft")).toBe(true);
    expect(edgeActive("a-L1")).toBe(true);
    expect(edgeActive("a-L2")).toBe(true);
    expect(nodeActive("L1")).toBe(true);
    expect(nodeActive("L2")).toBe(true);
  });

  it("with prune on, hides a node left with no active edge but keeps the hub", async () => {
    await act(async () => {
      addNode("aircraft");
      addNode("L1");
      addNode("S"); // connected to aircraft ONLY via subclass
      addEdge("a-L1", "aircraft", "L1", "list");
      addEdge("a-S", "aircraft", "S", "subclass");
    });
    await flush();

    await act(async () => {
      useOntologyQueryStore.getState().setPruneOrphans(true);
      useOntologyQueryStore.getState().setLinkKindActive("subclass", false);
    });
    await flush();

    // S had only the (now hidden) subclass edge → pruned.
    expect(nodeActive("S")).toBe(false);
    // The hub kept its other-type edge → stays visible.
    expect(nodeActive("aircraft")).toBe(true);
    expect(nodeActive("L1")).toBe(true);
    expect(edgeActive("a-L1")).toBe(true);
  });

  it("prune off leaves the isolated node visible (opt-in only)", async () => {
    await act(async () => {
      addNode("aircraft");
      addNode("L1");
      addNode("S");
      addEdge("a-L1", "aircraft", "L1", "list");
      addEdge("a-S", "aircraft", "S", "subclass");
    });
    await flush();

    await act(async () => {
      // prune stays OFF
      useOntologyQueryStore.getState().setLinkKindActive("subclass", false);
    });
    await flush();

    expect(nodeActive("S")).toBe(true); // isolated but visible without prune
  });
});

describe("prune toggle is a 1:1 projection of the query set", () => {
  beforeEach(() => {
    useNamedQueryStore.getState().setAll([]);
  });

  it("derives its on/off state from the presence of the marker query", () => {
    expect(selectPruneOrphans(useNamedQueryStore.getState().queries)).toBe(false);

    useOntologyQueryStore.getState().togglePruneOrphans();
    const on = useNamedQueryStore.getState().queries;
    expect(on.some((q) => q.id === PRUNE_ORPHANS_QUERY_ID)).toBe(true);
    expect(selectPruneOrphans(on)).toBe(true);

    useOntologyQueryStore.getState().togglePruneOrphans();
    const off = useNamedQueryStore.getState().queries;
    expect(off.some((q) => q.id === PRUNE_ORPHANS_QUERY_ID)).toBe(false);
    expect(selectPruneOrphans(off)).toBe(false);
  });

  it("setPruneOrphans is idempotent (no duplicate marker queries)", () => {
    useOntologyQueryStore.getState().setPruneOrphans(true);
    useOntologyQueryStore.getState().setPruneOrphans(true);
    expect(
      useNamedQueryStore.getState().queries.filter((q) => q.id === PRUNE_ORPHANS_QUERY_ID)
    ).toHaveLength(1);
  });
});
