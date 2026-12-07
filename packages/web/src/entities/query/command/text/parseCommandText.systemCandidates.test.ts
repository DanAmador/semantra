import { describe, expect, it } from "vitest";

import type { QueryTextContext } from "./queryTextTypes";

import { parseCommandText } from "./index";

/**
 * `parseCommandText` is the single candidate engine both the command palette and the inline
 * Query Composer consume: the same text + context yields the same candidates regardless of caller.
 */

const baseContext = (
  overrides: Partial<QueryTextContext> = {}
): QueryTextContext => ({
  knownKinds: ["Person", "Company"],
  entities: [],
  dataSources: [],
  selectedNodeIds: [],
  selectedEdgeKeys: [],
  ...overrides,
});

const kindCandidate = (candidates: ReturnType<typeof parseCommandText>) =>
  candidates.find((c) => c.id.endsWith("-kind:Person"));

describe("parseCommandText — kind-visibility system candidates (U1)", () => {
  it("emits no kind-visibility candidate when isKindHidden is absent (gated)", () => {
    const candidates = parseCommandText("Person", baseContext());
    expect(kindCandidate(candidates)).toBeUndefined();
  });

  it("offers Hide kind for a visible kind, minting a hideKind command", () => {
    const candidates = parseCommandText(
      "Person",
      baseContext({ isKindHidden: () => false })
    );
    const candidate = kindCandidate(candidates);
    expect(candidate?.label).toBe("Hide kind: Person");
    expect(candidate?.group).toBe("Traversal");
    expect(candidate?.commands).toEqual([
      { family: "traversal", kind: "hideKind", nodeKind: "Person" },
    ]);
  });

  it("offers Show kind for an already-hidden kind, minting a showKind command", () => {
    const candidates = parseCommandText(
      "Person",
      baseContext({ isKindHidden: (k) => k === "Person" })
    );
    const candidate = kindCandidate(candidates);
    expect(candidate?.label).toBe("Show kind: Person");
    expect(candidate?.commands).toEqual([
      { family: "traversal", kind: "showKind", nodeKind: "Person" },
    ]);
  });

  it("an explicit show verb forces showKind even when the kind is visible", () => {
    const candidates = parseCommandText(
      "show Person",
      baseContext({ isKindHidden: () => false })
    );
    const candidate = kindCandidate(candidates);
    expect(candidate?.commands).toEqual([
      { family: "traversal", kind: "showKind", nodeKind: "Person" },
    ]);
  });

  it("an explicit hide verb forces hideKind even when the kind is hidden", () => {
    const candidates = parseCommandText(
      "hide Person",
      baseContext({ isKindHidden: () => true })
    );
    const candidate = kindCandidate(candidates);
    expect(candidate?.commands).toEqual([
      { family: "traversal", kind: "hideKind", nodeKind: "Person" },
    ]);
  });
});

describe("parseCommandText — one engine, two chromes (U5)", () => {
  it("yields identical candidates for the same text + context (palette === composer)", () => {
    // Both surfaces build the same QueryTextContext and call parseCommandText.
    const ctx = baseContext({ isKindHidden: () => false });
    const paletteCandidates = parseCommandText("highlight Person", ctx);
    const composerCandidates = parseCommandText("highlight Person", baseContext({ isKindHidden: () => false }));
    expect(composerCandidates).toEqual(paletteCandidates);
  });

  it("mints the same commands a traversal candidate dispatches in either chrome", () => {
    const ctx = baseContext({ isKindHidden: () => false });
    const [best] = parseCommandText("highlight Person", ctx);
    // The commands array is what both `useQueryAuthoring` consumers dispatch.
    expect(best?.commands.length).toBeGreaterThan(0);
    expect(best?.group).toBe("Traversal");
  });
});
