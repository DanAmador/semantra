import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { evaluateTraversal } from "./evaluateTraversal";
import { EMPTY_FOLD_PLAN, type FoldHub } from "./fold/foldPlan";
import { publishFoldPlan } from "./fold/foldPlanStore";
import { useRecentResultGlowStore } from "./recentResultGlowStore";
import {
  getTransientQueries,
  SYSTEM_ATTRACT_TUG_QUERY_ID,
  SYSTEM_FOLD_HIDE_QUERY_ID,
  SYSTEM_FOLD_HUB_LABEL_QUERY_ID,
  SYSTEM_HOVER_LABEL_QUERY_ID,
  SYSTEM_HOST_ACTIVE_NOTE_QUERY_ID,
  SYSTEM_HOST_LINKS_LABEL_QUERY_ID,
  SYSTEM_HOST_SUBJECT_QUERY_ID,
  SYSTEM_HOVER_QUERY_ID,
  SYSTEM_NEW_RESULT_QUERY_ID,
  SYSTEM_PREVIEW_QUERY_ID,
} from "./systemQueries";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useHoverStore } from "@/entities/brain/store/hoverStore";
import { useOntologyPreviewStore } from "@/entities/ontology/store/ontologyPreviewStore";
import { isSerializableQuery } from "@/entities/query/model/queryOrigin";
import { useSelectionStore } from "@/features/interaction/state/selectionStore";
import {
  clearLocalizedTugsForTest,
  enqueueLocalizedTug,
} from "@/features/scene/derivation/attractTugLowering";
import { browserHost } from "@/shared/host/browserHost";
import { setHost } from "@/shared/host/currentHost";
import { useHostActiveNoteStore } from "@/shared/store/hostActiveNoteStore";
import { useHostShownStore } from "@/shared/store/hostShownStore";
import { useLabelStore } from "@/shared/store/labelStore";

const brain = createGraphologyBrain();

describe("transient system-query registry", () => {
  beforeEach(() => {
    useHoverStore.getState().clearHovered();
    useOntologyPreviewStore.getState().clearAll();
    useSelectionStore.getState().clear("all");
    useSelectionStore.getState().setInspectedNodeId(null);
    useSelectionStore.getState().clearDragNodes();
    useLabelStore.getState().setShowLabels(true);
    useLabelStore.getState().setShowEdgeLabelsOnHover(false);
    useRecentResultGlowStore.getState().clear();
    useHostActiveNoteStore.setState({ sceneId: null });
  });

  it("returns no entries while every source store is empty", () => {
    expect(getTransientQueries(brain)).toEqual([]);
  });

  it("rings the one note the plugin's pane shows, and asks for its links' names while labels are on", () => {
    const vault = createGraphologyBrain();
    for (const id of ["lisbon", "kyoto"]) vault.mutate.addNode(id, { id, label: id, type: "Note", active: true });
    const ids = () => getTransientQueries(vault).map((entry) => entry.query.id);
    useHostShownStore.setState({ nodeIds: ["lisbon"], subject: "lisbon" });
    expect(ids()).toEqual(["system:host-shown-label", SYSTEM_HOST_SUBJECT_QUERY_ID, SYSTEM_HOST_LINKS_LABEL_QUERY_ID]);
    expect(getTransientQueries(vault)[2].query.producer).toMatchObject({ source: { ids: ["kyoto"] } });
    const entries = getTransientQueries(vault);
    const painted = evaluateTraversal(vault, entries.map((entry) => entry.binding), entries.map((entry) => entry.query));
    expect([...painted.pathStopNodeIds]).toEqual(["lisbon"]);
    expect(painted.pathEdgeKeys.size).toBe(0);
    useLabelStore.getState().setShowLabels(false);
    expect(ids()).toEqual(["system:host-shown-label", SYSTEM_HOST_SUBJECT_QUERY_ID]);
    useHostShownStore.setState({ nodeIds: [], subject: null });
  });

  it("returns the hover STYLE and hover LABEL entries on hover, style first", () => {
    useHoverStore.getState().setHoveredNode("n1");
    const ids = getTransientQueries(brain).map((e) => e.query.id);
    expect(ids).toContain(SYSTEM_HOVER_QUERY_ID);
    expect(ids).toContain(SYSTEM_HOVER_LABEL_QUERY_ID);
    expect(ids.indexOf(SYSTEM_HOVER_QUERY_ID)).toBeLessThan(
      ids.indexOf(SYSTEM_HOVER_LABEL_QUERY_ID)
    );
  });

  it("suppresses hover/selection LABEL entries when showLabels is off, keeping style", () => {
    useLabelStore.getState().setShowLabels(false);
    useHoverStore.getState().setHoveredNode("n1");
    const ids = getTransientQueries(brain).map((e) => e.query.id);
    expect(ids).toContain(SYSTEM_HOVER_QUERY_ID);
    expect(ids).not.toContain(SYSTEM_HOVER_LABEL_QUERY_ID);
  });

  it("orders style entries (hover, preview) before label entries", () => {
    useOntologyPreviewStore.getState().setPreview(["n2"], []);
    useHoverStore.getState().setHoveredNode("n1");
    const ids = getTransientQueries(brain).map((e) => e.query.id);
    expect(ids.indexOf(SYSTEM_PREVIEW_QUERY_ID)).toBeLessThan(
      ids.indexOf(SYSTEM_HOVER_LABEL_QUERY_ID)
    );
  });

  it("uses stable ids regardless of which node is hovered", () => {
    useHoverStore.getState().setHoveredNode("n1");
    const first = getTransientQueries(brain)[0]?.query.id;
    useHoverStore.getState().setHoveredNode("n2");
    const second = getTransientQueries(brain)[0]?.query.id;
    expect(first).toBe(SYSTEM_HOVER_QUERY_ID);
    expect(second).toBe(SYSTEM_HOVER_QUERY_ID);
  });

  it("marks fresh results with a highlight entry FIRST so user gestures cascade over it", () => {
    useRecentResultGlowStore.getState().mark(["r1", "r2"]);
    useHoverStore.getState().setHoveredNode("n1");
    const entries = getTransientQueries(brain);
    const ids = entries.map((e) => e.query.id);
    expect(ids[0]).toBe(SYSTEM_NEW_RESULT_QUERY_ID);
    const style = entries[0]!;
    expect(style.binding.action).toBe("highlight");
    const src = style.query.producer;
    const nodeIds = src.kind === "pipeline" && src.source.kind === "byId" ? src.source.ids : [];
    expect(new Set(nodeIds)).toEqual(new Set(["r1", "r2"]));
  });

  it("never labels fresh results: a run can land hundreds of nodes, so the glow highlights only", () => {
    useRecentResultGlowStore.getState().mark(["r1", "r2", "r3"]);
    const labelled = getTransientQueries(brain)
      .filter((e) => e.binding.action === "label")
      .flatMap((e) =>
        e.query.producer.kind === "pipeline" && e.query.producer.source.kind === "byId"
          ? e.query.producer.source.ids
          : []
      );
    expect(labelled).not.toContain("r1");
    expect(labelled).not.toContain("r2");
    expect(labelled).not.toContain("r3");
  });

  it("emits no new-result entries once the glow set is empty", () => {
    useRecentResultGlowStore.getState().mark(["r1"]);
    useRecentResultGlowStore.getState().clear();
    const ids = getTransientQueries(brain).map((e) => e.query.id);
    expect(ids).not.toContain(SYSTEM_NEW_RESULT_QUERY_ID);
  });

  it("highlights the note open in the host, right after the fresh-result glow and before every gesture", () => {
    useRecentResultGlowStore.getState().mark(["r1"]);
    useHostActiveNoteStore.setState({ sceneId: "n1" });
    useHoverStore.getState().setHoveredNode("n2");
    const entries = getTransientQueries(brain);
    const ids = entries.map((e) => e.query.id);
    expect(ids[0]).toBe(SYSTEM_NEW_RESULT_QUERY_ID);
    expect(ids[1]).toBe(SYSTEM_HOST_ACTIVE_NOTE_QUERY_ID);
    expect(ids.indexOf(SYSTEM_HOST_ACTIVE_NOTE_QUERY_ID)).toBeLessThan(ids.indexOf(SYSTEM_HOVER_QUERY_ID));
    const entry = entries[1]!;
    expect(entry.binding.action).toBe("highlight");
    expect(entry.binding.target).toBe("nodes");
    const src = entry.query.producer;
    expect(src.kind === "pipeline" && src.source).toEqual({ kind: "byId", ids: ["n1"] });
  });

  it("emits no host-active-note entry while the host's open note is not in the Scene", () => {
    expect(getTransientQueries(brain).map((e) => e.query.id)).not.toContain(SYSTEM_HOST_ACTIVE_NOTE_QUERY_ID);
  });

  it("marks every entry transient/system and rejects it from serialization", () => {
    useHoverStore.getState().setHoveredNode("n1");
    useOntologyPreviewStore.getState().setPreview(["n2"], []);
    const entries = getTransientQueries(brain);
    expect(entries.length).toBeGreaterThan(0);
    for (const entry of entries) {
      expect(entry.query.transient).toBe(true);
      expect(entry.query.origin).toBe("system");
      expect(entry.binding.origin).toBe("system");
      expect(entry.binding.transient).toBe(true);
      expect(isSerializableQuery(entry.query)).toBe(false);
    }
  });
});

describe("attract-tug transient query (PX9)", () => {
  afterEach(() => clearLocalizedTugsForTest());

  const brainWith = (ids: string[]) => {
    const b = createGraphologyBrain();
    for (const id of ids) b.mutate.addNode(id, { id, label: id, type: "Node", active: true });
    return b;
  };

  it("is absent when no tug is active (TTL self-expire)", () => {
    const testBrain = brainWith(["hub", "leaf1"]);
    const entries = getTransientQueries(testBrain);
    expect(entries.some((e) => e.query.id === SYSTEM_ATTRACT_TUG_QUERY_ID)).toBe(false);
  });

  it("appears as an attract query over the tugged nodes while a tug is active", () => {
    const testBrain = brainWith(["hub", "leaf1", "leaf2"]);
    enqueueLocalizedTug({
      id: "t1",
      targetNodeId: "hub",
      nodeIds: ["leaf1", "leaf2"],
      direction: "in",
      durationMs: 10_000,
      startedAt: Date.now(),
      strength01: 0.7,
      damping01: 0.6,
      radius01: 0,
    });
    const entry = getTransientQueries(testBrain).find((e) => e.query.id === SYSTEM_ATTRACT_TUG_QUERY_ID);
    expect(entry).toBeTruthy();
    expect(entry!.binding.action).toBe("attract");
    expect(entry!.binding.origin).toBe("system");
    expect(entry!.binding.transient).toBe(true);
    // node set = tugged leaves ∪ target, resolved via byId
    const src = entry!.query.producer;
    const ids = src.kind === "pipeline" && src.source.kind === "byId" ? src.source.ids : [];
    expect(new Set(ids)).toEqual(new Set(["hub", "leaf1", "leaf2"]));
    expect(entry!.query.transient).toBe(true);
    expect(entry!.query.origin).toBe("system");
  });
});

describe("pathStore retired (#237)", () => {
  it("is gone: a found path is a path Query, and the path focus reads the queries", () => {
    expect(Object.keys(import.meta.glob("/src/features/interaction/state/pathStore.ts"))).toEqual([]);
  });
});

describe("the folded hubs' label entry (ticket semantra/supernodes/045)", () => {
  const hubs = new Map<string, FoldHub>([
    ["h1", { hub: "h1", groupId: "g1", label: "One", rung: 1, members: ["h1", "a"] }],
    ["h2", { hub: "h2", groupId: "g2", label: "Two", rung: 1, members: ["h2", "b", "c"] }],
  ]);
  const publish = () => publishFoldPlan(brain, { ...EMPTY_FOLD_PLAN, hubs });

  beforeEach(() => {
    useHoverStore.getState().clearHovered();
    useSelectionStore.getState().clear("all");
    useLabelStore.getState().setShowLabels(true);
    useLabelStore.getState().setShowEdgeLabelsOnHover(false);
  });
  afterEach(() => publishFoldPlan(brain, EMPTY_FOLD_PLAN));

  it("asks for a label on every hub, as a first-class system query a label binding witnesses", () => {
    publish();
    const entry = getTransientQueries(brain).find((candidate) => candidate.query.id === SYSTEM_FOLD_HUB_LABEL_QUERY_ID);
    expect(entry).toBeDefined();
    expect(entry!.binding).toMatchObject({ queryId: SYSTEM_FOLD_HUB_LABEL_QUERY_ID, action: "label", origin: "system", transient: true });
    expect(entry!.query.producer).toMatchObject({ kind: "pipeline", source: { kind: "byId", ids: ["h1", "h2"] } });
    expect(isSerializableQuery(entry!.query)).toBe(false);
  });

  it("is absent with no fold, and with the labels turned off", () => {
    expect(getTransientQueries(brain).map((entry) => entry.query.id)).not.toContain(SYSTEM_FOLD_HUB_LABEL_QUERY_ID);
    publish();
    useLabelStore.getState().setShowLabels(false);
    expect(getTransientQueries(brain).map((entry) => entry.query.id)).not.toContain(SYSTEM_FOLD_HUB_LABEL_QUERY_ID);
  });
});

describe("the fold's hide under a later paint (ticket semantra/obsidian-launch/320)", () => {
  const folded = createGraphologyBrain();
  folded.mutate.addNode("hub", { id: "hub", label: "Hub", type: "note", active: true });
  folded.mutate.addNode("member", { id: "member", label: "Member", type: "note", active: true, foldedInto: "hub" } as never);

  afterEach(() => {
    publishFoldPlan(folded, EMPTY_FOLD_PLAN);
    setHost(browserHost);
  });

  const dimmedAfterFold = () => {
    publishFoldPlan(folded, { ...EMPTY_FOLD_PLAN, hubOf: new Map([["member", "hub"]]) });
    const entry = getTransientQueries(folded).find((candidate) => candidate.query.id === SYSTEM_FOLD_HIDE_QUERY_ID)!;
    const dim = { ...entry.query, id: "dim", handle: "dim" };
    return evaluateTraversal(
      folded,
      [entry.binding, { ...entry.binding, queryId: "dim", action: "dim", final: false }],
      [entry.query, dim],
    );
  };

  it("keeps a folded member hidden in a host's pane", () => {
    setHost({ ...browserHost, preferredLayout: "thin" });
    const result = dimmedAfterFold();
    expect([...result.hiddenNodeIds]).toEqual(["member"]);
    expect([...result.dimmedNodeIds]).toEqual([]);
  });

  it("leaves the last paint in charge in the browser", () => {
    expect([...dimmedAfterFold().dimmedNodeIds]).toEqual(["member"]);
  });
});
