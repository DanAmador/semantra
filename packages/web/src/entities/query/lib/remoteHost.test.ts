import { describe, expect, it } from "vitest";

import { pathProposal, type RemoteHost } from "./remoteHost";

// pathProposal only reads host.connectorId/sourceId/sourceName (via planFor); the
// connector object itself is never dereferenced, so a bare stub suffices here.
const host = (sourceName: string): RemoteHost => ({
  connector: {} as RemoteHost["connector"],
  connectorId: "wikidata",
  sourceId: "src-1",
  sourceName,
});

const A = { id: "Q1", label: "A" };
const B = { id: "Q2", label: "B" };

describe("pathProposal", () => {
  it("names the endpoints by default: 'Source → Target'", () => {
    const proposal = pathProposal(host("Wikidata"), { sources: [A], targets: [B] });
    expect(proposal.explanation).toBe("A → B");
  });

  it("falls back to the 'through {source}' phrase when an endpoint has no label", () => {
    const proposal = pathProposal(host("Wikidata"), { sources: [], targets: [B] });
    expect(proposal.explanation).toBe("Trace a bounded connection through Wikidata.");
  });

  it("accepts the Wikidata 'from X to Y in {source}' phrase override byte-for-byte", () => {
    const proposal = pathProposal(
      host("Wikidata"),
      { sources: [A], targets: [B] },
      "Trace a bounded connection from A to B in Wikidata.",
    );
    expect(proposal.explanation).toBe("Trace a bounded connection from A to B in Wikidata.");
  });

  it("omits the semantic key entirely for a strict path (absent, not undefined)", () => {
    const { operation } = pathProposal(host("W"), { sources: [A], targets: [B] }).plan;
    expect(operation.kind).toBe("path");
    expect("semantic" in operation).toBe(false);
  });

  it("carries semantic.intent for a beam path", () => {
    const { operation } = pathProposal(host("W"), {
      sources: [A],
      targets: [B],
      intent: "how related",
    }).plan;
    expect(operation).toMatchObject({ semantic: { intent: "how related" } });
  });

  it("treats an empty-string intent as strict (no semantic key)", () => {
    const { operation } = pathProposal(host("W"), { sources: [A], targets: [B], intent: "" }).plan;
    expect("semantic" in operation).toBe(false);
  });

  it("threads unresolved terms through unchanged", () => {
    const proposal = pathProposal(host("W"), { sources: [], targets: [] }, undefined, [
      { role: "entity", text: "Foo" },
    ]);
    expect(proposal.unresolved).toEqual([{ role: "entity", text: "Foo" }]);
  });
});
