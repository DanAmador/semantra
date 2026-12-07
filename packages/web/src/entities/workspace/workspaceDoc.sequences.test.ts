import { beforeEach, describe, expect, it } from "vitest";

import { useSequenceStore } from "@/entities/query/store/sequenceStore";
import { hydrateWorkspace, serializeWorkspace } from "@/entities/workspace/workspaceDoc";

const baseDoc = { version: 1 as const, sources: [], namedQueries: [] };

describe("workspaceDoc sequences", () => {
  beforeEach(() => {
    useSequenceStore.getState().clear();
  });

  it("round-trips sequences and the active id", async () => {
    const sequences = [
      { id: "s1", title: "Arc", blocks: [{ id: "b1", enables: ["seed"] }] },
    ];
    await hydrateWorkspace({ ...baseDoc, sequences, activeSequenceId: "s1" });

    const doc = serializeWorkspace();
    expect(doc.sequences).toEqual(sequences);
    expect(doc.activeSequenceId).toBe("s1");
  });

  it("round-trips an ordered Timeline's order, and a sequence from before it loads with none (ticket 123)", async () => {
    const ordered = {
      id: "o1",
      title: "note by created",
      blocks: [{ id: "o1:0", enables: ["by-1"] }],
      order: { orderBy: "created", scope: { kind: "byKind" as const, nodeKind: "note" } },
    };
    const manual = { id: "s1", title: "Arc", blocks: [{ id: "b1", enables: ["seed"] }] };
    await hydrateWorkspace({ ...baseDoc, sequences: [ordered, manual], activeSequenceId: "o1" });

    const doc = serializeWorkspace();
    expect(doc.sequences).toEqual([ordered, manual]);
    expect(doc.sequences?.[1]).not.toHaveProperty("order");
    await hydrateWorkspace(JSON.parse(JSON.stringify(doc)));
    expect(useSequenceStore.getState().sequences[0]!.order).toEqual(ordered.order);
  });

  it("round-trips the One step mode, loads an order with no mode as Grow, and rejects an unknown mode (ticket 124)", async () => {
    const block = { id: "o1:0", enables: ["by-1"] };
    const slice = { id: "o1", title: "By created", blocks: [block], order: { orderBy: "created", mode: "slice" as const } };
    const older = { id: "o2", title: "By tag", blocks: [{ id: "o2:0", enables: ["by-2"] }], order: { orderBy: "tag" } };
    await hydrateWorkspace({ ...baseDoc, sequences: [slice, older], activeSequenceId: "o1" });
    const doc = serializeWorkspace();
    expect(doc.sequences).toEqual([slice, older]);
    expect(doc.sequences?.[1]?.order).not.toHaveProperty("mode");
    await hydrateWorkspace(JSON.parse(JSON.stringify(doc)));
    expect(useSequenceStore.getState().sequences[0]!.order).toEqual(slice.order);
    expect(useSequenceStore.getState().sequences[1]!.order?.mode).toBeUndefined();

    await expect(
      hydrateWorkspace({ ...baseDoc, sequences: [{ ...slice, order: { orderBy: "created", mode: "shrink" } }] } as never),
    ).rejects.toThrow(/malformed/i);
    expect(useSequenceStore.getState().sequences[0]!.order).toEqual(slice.order);
  });

  it("rejects an order that names no field before clearing any store (ticket 123)", async () => {
    await hydrateWorkspace({ ...baseDoc, sequences: [{ id: "s1", title: "Keep me", blocks: [] }] });
    await expect(
      hydrateWorkspace({ ...baseDoc, sequences: [{ id: "o", title: "x", blocks: [], order: { scope: null } }] } as never),
    ).rejects.toThrow(/malformed/i);
    expect(useSequenceStore.getState().sequences[0]!.title).toBe("Keep me");
  });

  it("never serializes block stats", async () => {
    await hydrateWorkspace({
      ...baseDoc,
      sequences: [{ id: "s1", title: "Arc", blocks: [{ id: "b1", enables: [] }] }],
    });
    useSequenceStore.getState().setBlockStats("b1", { nodes: 9, edges: 4, kinds: [] });

    expect(JSON.stringify(serializeWorkspace())).not.toContain("\"nodes\":9");
  });

  it("hydrates a doc with no sequences key unchanged", async () => {
    await expect(hydrateWorkspace(baseDoc)).resolves.toBeUndefined();
    expect(useSequenceStore.getState().sequences).toEqual([]);
  });

  it("omits the keys entirely when there are no sequences", () => {
    expect(serializeWorkspace().sequences).toBeUndefined();
  });

  it("rejects a malformed sequences key BEFORE clearing any store", async () => {
    await hydrateWorkspace({
      ...baseDoc,
      sequences: [{ id: "s1", title: "Keep me", blocks: [{ id: "b1", enables: [] }] }],
    });

    await expect(
      hydrateWorkspace({ ...baseDoc, sequences: [{ id: 1, blocks: "nope" }] }),
    ).rejects.toThrow(/malformed/i);

    // The prior workspace survived: the throw happened in parse, before the clear.
    expect(useSequenceStore.getState().sequences[0]!.title).toBe("Keep me");
  });

  describe("the timeline's collapse", () => {
    it("writes timelineCollapsed: true when collapsed and omits the key when not", () => {
      expect(serializeWorkspace()).not.toHaveProperty("timelineCollapsed");
      useSequenceStore.getState().setTimelineCollapsed(true);
      expect(serializeWorkspace().timelineCollapsed).toBe(true);
      useSequenceStore.getState().setTimelineCollapsed(false);
      expect(serializeWorkspace()).not.toHaveProperty("timelineCollapsed");
    });

    it("writes no panels key (docked layout spec R7)", () => {
      useSequenceStore.getState().setTimelineCollapsed(true);
      expect(serializeWorkspace()).not.toHaveProperty("panels");
    });

    it("collapses the timeline when a doc says timelineCollapsed", async () => {
      await hydrateWorkspace({ ...baseDoc, timelineCollapsed: true });
      expect(useSequenceStore.getState().timelineCollapsed).toBe(true);
    });

    it("expands it again for a doc that does not say so", async () => {
      useSequenceStore.getState().setTimelineCollapsed(true);
      await hydrateWorkspace(baseDoc);
      expect(useSequenceStore.getState().timelineCollapsed).toBe(false);
    });

    it("reads a legacy doc's panels.collapsedGroups entry as collapsed, and ignores the rest of panels", async () => {
      await hydrateWorkspace({
        ...baseDoc,
        panels: {
          mode: "explore",
          panels: [],
          activeTabsByGroup: {},
          collapsedGroups: ["sequence-timeline", "other-group"],
        },
      });
      expect(useSequenceStore.getState().timelineCollapsed).toBe(true);
      // Saved again, it is written the new way, and the legacy key is gone.
      const doc = serializeWorkspace();
      expect(doc.timelineCollapsed).toBe(true);
      expect(doc).not.toHaveProperty("panels");
    });

    it("rejects a timelineCollapsed that is not true before clearing any store", async () => {
      await hydrateWorkspace({
        ...baseDoc,
        sequences: [{ id: "s1", title: "Keep me", blocks: [{ id: "b1", enables: [] }] }],
      });
      await expect(
        hydrateWorkspace({ ...baseDoc, timelineCollapsed: "yes" } as never),
      ).rejects.toThrow(/malformed/i);
      expect(useSequenceStore.getState().sequences[0]!.title).toBe("Keep me");
    });
  });
});
