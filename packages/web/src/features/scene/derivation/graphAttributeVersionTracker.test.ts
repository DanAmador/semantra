import { describe, expect, it } from "vitest";

import { getAttrVersion } from "./graphAttributeVersionTracker";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import type { GraphologyBrain } from "@/entities/brain/model/graphologyBrain";

// Mirrors the anchor pattern from pipelineResolvers.test.ts.
const seedBrain = () => {
  const brain = createGraphologyBrain();
  brain.mutate.addNode("a", { id: "a", label: "a", type: "Node", active: true });
  brain.mutate.addNode("b", { id: "b", label: "b", type: "Node", active: true });
  brain.mutate.addEdge("e-ab", "a", "b", {
    id: "e-ab",
    source: "a",
    target: "b",
    type: "link",
    active: true,
  });
  return brain;
};

// `eachNodeAttributesUpdated` / `eachEdgeAttributesUpdated` are graphology bulk-update
// events (from `updateEachNodeAttributes`/`updateEachEdgeAttributes`, driven by the
// brain's `updateEachNode`/`updateEachEdge` bulk-paint API). To exercise the tracker in
// isolation — including the no-hints branch, which the real API never emits — we stub
// just enough of the brain surface to emit these events directly, like
// graphEventDispatcher.test.ts's FakeBrain. `brain.on`/`brain.off` forward straight to
// the underlying graphology emitter.
class FakeBrain {
  readonly listeners = new Map<string, Set<(payload?: unknown) => void>>();

  readonly on = (event: string, handler: (payload?: unknown) => void) => {
    let handlers = this.listeners.get(event);
    if (!handlers) {
      handlers = new Set();
      this.listeners.set(event, handlers);
    }
    handlers.add(handler);
  };

  readonly off = (event: string, handler: (payload?: unknown) => void) => {
    this.listeners.get(event)?.delete(handler);
  };

  emit(event: string, payload?: unknown) {
    this.listeners.get(event)?.forEach((handler) => handler(payload));
  }
}

describe("graphAttributeVersionTracker", () => {
  it("does not share version maps across different brains", () => {
    const brainA = seedBrain();
    const brainB = seedBrain();

    getAttrVersion(brainA, "label");
    brainA.mutate.updateNodeAttribute("a", "label", "a2");

    expect(getAttrVersion(brainA, "label")).toBe(1);
    expect(getAttrVersion(brainB, "label")).toBe(0);
  });

  it("bumps only the touched attribute's version on a single-attr set", () => {
    const brain = seedBrain();

    getAttrVersion(brain, "label");
    getAttrVersion(brain, "type");

    brain.mutate.updateNodeAttribute("a", "label", "a2");

    expect(getAttrVersion(brain, "label")).toBe(1);
    expect(getAttrVersion(brain, "type")).toBe(0);
  });

  it("bumps all previously-seen attr versions on an eachNodeAttributesUpdated batch without hints", () => {
    const brain = new FakeBrain();
    const typedBrain = brain as unknown as GraphologyBrain;

    // Prime the tracker's "known keys" set via real single-attr bumps first —
    // getAttrVersion() alone only reads, it never registers a key as seen.
    getAttrVersion(typedBrain, "label");
    getAttrVersion(typedBrain, "type");
    brain.emit("nodeAttributesUpdated", { type: "set", key: "a", name: "label", attributes: {} });
    brain.emit("nodeAttributesUpdated", { type: "set", key: "a", name: "type", attributes: {} });

    expect(getAttrVersion(typedBrain, "label")).toBe(1);
    expect(getAttrVersion(typedBrain, "type")).toBe(1);

    brain.emit("eachNodeAttributesUpdated", { hints: {} });

    expect(getAttrVersion(typedBrain, "label")).toBe(2);
    expect(getAttrVersion(typedBrain, "type")).toBe(2);
  });

  it("bumps only the hinted attrs on an eachNodeAttributesUpdated batch with hints", () => {
    const brain = new FakeBrain();
    const typedBrain = brain as unknown as GraphologyBrain;

    getAttrVersion(typedBrain, "label");
    getAttrVersion(typedBrain, "type");
    brain.emit("nodeAttributesUpdated", { type: "set", key: "a", name: "label", attributes: {} });
    brain.emit("nodeAttributesUpdated", { type: "set", key: "a", name: "type", attributes: {} });

    expect(getAttrVersion(typedBrain, "label")).toBe(1);
    expect(getAttrVersion(typedBrain, "type")).toBe(1);

    brain.emit("eachNodeAttributesUpdated", { hints: { attributes: ["label"] } });

    expect(getAttrVersion(typedBrain, "label")).toBe(2);
    expect(getAttrVersion(typedBrain, "type")).toBe(1);
  });
});
