import { describe, expect, it } from "vitest";

import {
  COMPOSER_REGISTRY,
  DEFAULT_COMPOSER_INPUTS,
  getComposerDescriptor,
  type ComposerDescriptor,
  type ComposerInputs,
} from "./composerRegistry";

const inputs = (over: Partial<ComposerInputs> = {}): ComposerInputs => ({
  ...DEFAULT_COMPOSER_INPUTS,
  ...over,
});

describe("composerRegistry", () => {
  it("effect-all builds an applyEffect over all nodes and is always ready", () => {
    const d = getComposerDescriptor("effect-all")!;
    expect(d.isReady(inputs())).toBe(true);
    expect(d.build(inputs({ effect: "dim" }))).toEqual({
      family: "traversal",
      kind: "applyEffect",
      source: { kind: "all" },
      effectors: [],
      action: "dim",
    });
  });

  it("effect-by-kind requires a kind and builds a byKind source", () => {
    const d = getComposerDescriptor("effect-by-kind")!;
    expect(d.isReady(inputs({ kind: "" }))).toBe(false);
    expect(d.isReady(inputs({ kind: "  " }))).toBe(false);
    expect(d.isReady(inputs({ kind: "Person" }))).toBe(true);
    expect(d.build(inputs({ kind: " Person ", effect: "highlight" }))).toEqual({
      family: "traversal",
      kind: "applyEffect",
      source: { kind: "byKind", nodeKind: "Person" },
      effectors: [],
      action: "highlight",
    });
  });

  it("no longer registers the retired rag/embedding descriptors", () => {
    // `rag` is gone from the vocabulary entirely, and embedding search is now
    // authored as a sink by the `semantic` verb — neither is composer-authorable.
    expect(getComposerDescriptor("structural-rag")).toBeUndefined();
    expect(getComposerDescriptor("structural-embedding")).toBeUndefined();
  });

  it("every descriptor produces a non-empty preview string", () => {
    for (const d of COMPOSER_REGISTRY) {
      expect(d.preview(inputs({ kind: "Person", text: "hello" })).length).toBeGreaterThan(0);
    }
  });

  it("descriptor ids are unique", () => {
    const ids = COMPOSER_REGISTRY.map((d) => d.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("slots/renderSlots extension is additive — shipped descriptors declare none", () => {
    for (const d of COMPOSER_REGISTRY) {
      expect(d.slots).toBeUndefined();
      expect(d.renderSlots).toBeUndefined();
    }
  });

  it("a slot-based descriptor satisfies the extended interface", () => {
    const slotDescriptor: ComposerDescriptor = {
      id: "slot-path",
      label: "Path",
      group: "Structural",
      hint: "find a path between two entities",
      fields: [],
      isReady: () => true,
      build: () => ({
        family: "remote",
        proposal: {
          canonicalText: "path A to B",
          plan: {
            kind: "remote",
            connectorId: "wikidata",
            sourceId: "s",
            sourceName: "Wikidata",
            operation: {
              kind: "path",
              sources: [{ id: "A", label: "A" }],
              targets: [{ id: "B", label: "B" }],
            },
          },
          explanation: "shortest path from A to B",
          unresolved: [],
          warnings: [],
        },
      }),
      preview: () => "path",
      slots: { kind: "path", endpoints: 2 },
      renderSlots: () => null,
    };
    expect(slotDescriptor.slots).toEqual({ kind: "path", endpoints: 2 });
    expect(
      slotDescriptor.renderSlots?.({ sourceId: "s", onExit: () => {} })
    ).toBeNull();
  });
});
