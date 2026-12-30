import { afterEach, describe, expect, it, vi } from "vitest";

const { toast } = vi.hoisted(() => ({ toast: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

import { hideSelectedNodes } from "./hideSelection";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store/graphStore";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { __resetQueryHistoryForTest } from "@/features/interaction/state/queryHistoryStore";

afterEach(() => {
  toast.mockClear();
  __resetQueryHistoryForTest();
  useNamedQueryStore.getState().clear();
  useGraphStore.setState({ brain: createGraphologyBrain(), sourceIndex: new Map() });
});

describe("hideSelectedNodes", () => {
  it("mints a user-authored, enabled hide query over the given ids", () => {
    hideSelectedNodes(["b", "a"]);

    const queries = useNamedQueryStore.getState().queries;
    expect(queries).toHaveLength(1);
    const query = queries[0]!;
    expect(query.origin).toBe("user");
    expect(query.action).toBe("hide");
    expect(query.target).toBe("nodes");
    expect(query.enabled).toBe(true);
    expect(query.producer).toMatchObject({
      kind: "pipeline",
      source: { kind: "byId", ids: ["a", "b"] },
    });
  });

  it("does nothing for an empty selection", () => {
    hideSelectedNodes([]);
    expect(useNamedQueryStore.getState().queries).toHaveLength(0);
    expect(toast).not.toHaveBeenCalled();
  });

  it("mints a separate query each time, never merging with a prior hide", () => {
    hideSelectedNodes(["a"]);
    hideSelectedNodes(["b"]);

    const queries = useNamedQueryStore.getState().queries;
    expect(queries).toHaveLength(2);
    expect(queries.every((q) => q.action === "hide")).toBe(true);
  });

  it("dedupes and sorts the ids it stores", () => {
    hideSelectedNodes(["c", "a", "a", "b"]);
    const query = useNamedQueryStore.getState().queries[0]!;
    expect(query.producer.kind === "pipeline" && query.producer.source.kind === "byId"
      ? query.producer.source.ids
      : null
    ).toEqual(["a", "b", "c"]);
  });

  it("shows a notice naming the hidden node whose Undo action restores it", async () => {
    const brain = createGraphologyBrain();
    brain.mutate.addNode("node-analysis", { id: "node-analysis", label: "Analysis" });
    useGraphStore.setState({ brain, sourceIndex: new Map() });

    hideSelectedNodes(["node-analysis"]);

    expect(useNamedQueryStore.getState().queries).toHaveLength(1);
    expect(toast).toHaveBeenCalledWith(
      "Hid Analysis",
      expect.objectContaining({
        action: expect.objectContaining({ label: "Undo", onClick: expect.any(Function) }),
      }),
    );

    const [, options] = toast.mock.calls[0] as [string, { action: { onClick: () => void } }];
    options.action.onClick();
    await Promise.resolve();

    expect(useNamedQueryStore.getState().queries).toHaveLength(0);
  });

  it("does not undo a later hide from an older notice", async () => {
    hideSelectedNodes(["a"]);
    await Promise.resolve();
    const [, options] = toast.mock.calls[0] as [string, { action: { onClick: () => void } }];
    hideSelectedNodes(["b"]);
    await Promise.resolve();
    options.action.onClick();
    await Promise.resolve();
    expect(useNamedQueryStore.getState().queries).toHaveLength(2);
    expect(toast).toHaveBeenCalledWith("That hide is no longer the latest step");
  });

  it("shows a count notice when hiding multiple nodes", () => {
    hideSelectedNodes(["a", "b"]);
    expect(toast).toHaveBeenCalledWith(
      "Hid 2 nodes",
      expect.objectContaining({
        action: expect.objectContaining({ label: "Undo" }),
      }),
    );
  });
});
