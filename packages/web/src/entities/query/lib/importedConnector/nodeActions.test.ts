// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

import { importedNodeActions, openLinkAction } from "./nodeActions";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import type { BrainNodeAttributes } from "@/entities/brain/model/graphologyBrain.types";
import { useGraphStore } from "@/entities/brain/store/graphStore";
import { nodeActionLabel } from "@/entities/query/model/connector";
import { browserHost } from "@/shared/host/browserHost";
import { setHost } from "@/shared/host/currentHost";

const node = (properties: Record<string, unknown>): BrainNodeAttributes =>
  ({ id: "imported-x:pull:2", label: "Pull", type: "Pull request", active: true, properties }) as BrainNodeAttributes;

let undo: (() => void) | undefined;
afterEach(() => {
  undo?.();
  vi.restoreAllMocks();
});

describe("the open-link action every imported node has", () => {
  it("is among the imported connector's actions, an opening one", () => {
    expect(importedNodeActions()).toContain(openLinkAction);
    expect(openLinkAction.role).toBe("open");
  });

  it("applies to a node with a web address, named for its site", () => {
    const pull = node({ url: "https://github.com/acme/rocket/pull/2" });
    expect(openLinkAction.appliesTo?.(pull)).toBe(true);
    expect(nodeActionLabel(openLinkAction, pull)).toBe("Open on github.com");
    expect(openLinkAction.appliesTo?.(node({ name: "N" }))).toBe(false);
  });

  it("opens the address in a new tab without an opener", () => {
    const brain = createGraphologyBrain();
    useGraphStore.setState({ brain });
    brain.mutate.addNode("imported-x:pull:2", node({ url: "https://github.com/acme/rocket/pull/2" }));
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    openLinkAction.run({ nodeId: "imported-x:pull:2", sourceId: "" });
    expect(open).toHaveBeenCalledWith("https://github.com/acme/rocket/pull/2", "_blank", "noopener,noreferrer");
  });

  it("goes through the host when it opens addresses itself", () => {
    const brain = createGraphologyBrain();
    useGraphStore.setState({ brain });
    brain.mutate.addNode("imported-x:pull:2", node({ url: "https://github.com/acme/rocket/pull/2" }));
    const openExternal = vi.fn();
    undo = setHost({ ...browserHost, kind: "obsidian", openExternal });
    openLinkAction.run({ nodeId: "imported-x:pull:2", sourceId: "" });
    expect(openExternal).toHaveBeenCalledWith("https://github.com/acme/rocket/pull/2");
  });

  it("never hands the host an address it refuses: an http one opens in a new tab instead", () => {
    const brain = createGraphologyBrain();
    useGraphStore.setState({ brain });
    brain.mutate.addNode("imported-x:thing:1", node({ url: "http://example.org/thing" }));
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    const openExternal = vi.fn();
    undo = setHost({ ...browserHost, kind: "obsidian", openExternal });
    openLinkAction.run({ nodeId: "imported-x:thing:1", sourceId: "" });
    expect(openExternal).not.toHaveBeenCalled();
    expect(open).toHaveBeenCalledWith("http://example.org/thing", "_blank", "noopener,noreferrer");
  });
});
