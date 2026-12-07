import { describe, expect, it } from "vitest";

import {
  deriveSourceTriples,
  nodeTriples,
  triplesFromPayload,
  type TripleGraphView,
} from "./tripleView";

import type {
  BrainLinkAttributes,
  BrainNodeAttributes,
} from "@/entities/brain/model/graphologyBrain.types";

const node = (attrs: Partial<BrainNodeAttributes> & { id: string }): BrainNodeAttributes =>
  ({ label: attrs.id, ...attrs }) as BrainNodeAttributes;

/**
 * A pure in-memory graph view standing in for the graphology brain. The real
 * `brain.ingest` is async with fuzzy node matching, so unit tests drive the pure
 * `deriveSourceTriples` directly with deterministic nodes/edges.
 */
const graphView = (
  nodes: BrainNodeAttributes[],
  edges: Array<{
    key: string;
    attrs: Partial<BrainLinkAttributes>;
    source: string;
    target: string;
  }> = [],
): TripleGraphView => ({
  forEachNode: (cb) => nodes.forEach((n) => cb(n.id, n)),
  forEachEdge: (cb) =>
    edges.forEach((e) => cb(e.key, e.attrs as BrainLinkAttributes, e.source, e.target)),
});

describe("nodeTriples", () => {
  it("translates top-level data properties into property triples", () => {
    const triples = nodeTriples(
      node({
        id: "src:Q42",
        label: "Douglas Adams",
        type: "Human",
        properties: { occupation: "writer", birth_year: 1952 },
      }),
    );

    expect(triples).toEqual([
      {
        id: "src:Q42|occupation",
        kind: "property",
        subject: { id: "src:Q42", label: "Douglas Adams", type: "Human" },
        predicate: "Occupation",
        object: null,
        value: "writer",
      },
      {
        id: "src:Q42|birth_year",
        kind: "property",
        subject: { id: "src:Q42", label: "Douglas Adams", type: "Human" },
        predicate: "Birth Year",
        object: null,
        value: "1952",
      },
    ]);
  });

  it("prefers extractedAttributes and hides internal plumbing keys", () => {
    const triples = nodeTriples(
      node({
        id: "n1",
        properties: {
          sourceId: "should-be-hidden",
          provenanceRunIds: ["r1"],
          extractedAttributes: { role: "Founder" },
        },
      }),
    );

    expect(triples).toHaveLength(1);
    expect(triples[0]).toMatchObject({ predicate: "Role", value: "Founder" });
  });

  it("skips empty values and falls back to the id when label is missing", () => {
    const triples = nodeTriples(
      node({ id: "n2", label: "", properties: { a: "", b: undefined, c: "kept" } }),
    );

    expect(triples).toHaveLength(1);
    expect(triples[0]).toMatchObject({
      subject: { id: "n2", label: "n2" },
      value: "kept",
    });
  });

  it("joins array values and serializes object values", () => {
    const triples = nodeTriples(
      node({ id: "n3", properties: { aliases: ["a", "b"], meta: { x: 1 } } }),
    );

    expect(triples.find((t) => t.predicate === "Aliases")?.value).toBe("a, b");
    expect(triples.find((t) => t.predicate === "Meta")?.value).toBe('{"x":1}');
  });

  // Requirement 1.1 — a property triple is only ever emitted when its
  // *formatted* value has real content. Each of these formats to "" (or, for
  // the comma-only case, to a string with no content once separators are
  // stripped — see `isBlankFormattedValue`'s docblock for that judgment call).
  it("emits no triple for a formatted-empty value: empty array", () => {
    const triples = nodeTriples(node({ id: "volcano", properties: { instanceOf: [] } }));
    expect(triples).toHaveLength(0);
  });

  it("emits no triple for a formatted-empty value: [null]", () => {
    const triples = nodeTriples(node({ id: "n", properties: { a: [null] } }));
    expect(triples).toHaveLength(0);
  });

  it('emits no triple for a formatted-empty value: [""]', () => {
    const triples = nodeTriples(node({ id: "n", properties: { a: [""] } }));
    expect(triples).toHaveLength(0);
  });

  it("emits no triple for a formatted-empty value: undefined", () => {
    const triples = nodeTriples(node({ id: "n", properties: { a: undefined } }));
    expect(triples).toHaveLength(0);
  });

  it("emits no triple for a formatted-empty value: null", () => {
    const triples = nodeTriples(node({ id: "n", properties: { a: null } }));
    expect(triples).toHaveLength(0);
  });

  it('emits no triple for a formatted-empty value: ""', () => {
    const triples = nodeTriples(node({ id: "n", properties: { a: "" } }));
    expect(triples).toHaveLength(0);
  });

  it('treats a comma-only formatted result (["",""]) as empty too', () => {
    // Judgment call (documented on `isBlankFormattedValue`): ", " has no real
    // content once its separators are stripped, so it gets the same
    // no-triple treatment as a genuinely empty string.
    const triples = nodeTriples(node({ id: "n", properties: { a: ["", ""] } }));
    expect(triples).toHaveLength(0);
  });

  it("still emits a triple for a normal array and a normal scalar", () => {
    const triples = nodeTriples(
      node({ id: "n", properties: { list: ["a", "b"], scalar: "value" } }),
    );

    expect(triples.find((t) => t.predicate === "List")?.value).toBe("a, b");
    expect(triples.find((t) => t.predicate === "Scalar")?.value).toBe("value");
  });

  // Requirement — sparse arrays (common in Wikidata payloads) must not leave a dangling
  // ", " separator pointing at nothing once the blank item is dropped.
  it("drops a leading blank item instead of leaving a dangling separator", () => {
    const triples = nodeTriples(node({ id: "n", properties: { a: [null, "a"] } }));
    expect(triples.find((t) => t.predicate === "A")?.value).toBe("a");
  });

  it("drops a blank item in the middle of an array", () => {
    const triples = nodeTriples(node({ id: "n", properties: { a: ["a", null, "b"] } }));
    expect(triples.find((t) => t.predicate === "A")?.value).toBe("a, b");
  });

  it("drops multiple leading blank items from an array", () => {
    const triples = nodeTriples(node({ id: "n", properties: { a: [null, null, "z"] } }));
    expect(triples.find((t) => t.predicate === "A")?.value).toBe("z");
  });
});

describe("deriveSourceTriples", () => {
  it("derives property and relation triples for a source's nodes and links", () => {
    const view = graphView(
      [
        node({ id: "S:Q1", label: "Ada", type: "Human", sourceId: "S", properties: { field: "math" } }),
        node({ id: "S:Q2", label: "Analytical Engine", type: "Machine", sourceId: "S" }),
      ],
      [{ key: "e1", attrs: { type: "designed" }, source: "S:Q1", target: "S:Q2" }],
    );

    const triples = deriveSourceTriples(view, "S");

    expect(triples.find((t) => t.kind === "relation")).toMatchObject({
      id: "e1",
      predicate: "Designed",
      subject: { id: "S:Q1", label: "Ada" },
      object: { id: "S:Q2", label: "Analytical Engine", type: "Machine" },
      value: null,
    });
    expect(triples.find((t) => t.kind === "property")).toMatchObject({
      subject: { id: "S:Q1" },
      predicate: "Field",
      value: "math",
    });
  });

  it("excludes nodes and edges owned by a different source", () => {
    const view = graphView(
      [
        node({ id: "A:1", label: "Mine", sourceId: "A", properties: { k: "v" } }),
        node({ id: "B:1", label: "Theirs", sourceId: "B", properties: { k: "v" } }),
      ],
      [{ key: "x", attrs: { type: "rel" }, source: "A:1", target: "B:1" }],
    );

    const triples = deriveSourceTriples(view, "A");
    const ids = triples.flatMap((t) => [t.subject.id, t.object?.id]);
    expect(ids).toContain("A:1");
    expect(ids).not.toContain("B:1");
    // The cross-source edge is dropped — only one endpoint is owned by A.
    expect(triples.some((t) => t.kind === "relation")).toBe(false);
  });

  it("includes nodes from compound sub-sources (spawned kind slices)", () => {
    const view = graphView([
      node({ id: "S:Q9", label: "Spawned", sourceId: "S:Human", properties: { k: "v" } }),
    ]);

    const triples = deriveSourceTriples(view, "S");
    expect(triples.some((t) => t.subject.id === "S:Q9")).toBe(true);
  });

  // Requirement 1.2 — relation predicates go through the same `humanizePredicate`
  // as property predicates, so searching for a node no longer shows the same
  // predicate twice under two different casings ("Instance Of" vs "instance of").
  it("humanizes a space-separated edge type", () => {
    const view = graphView(
      [
        node({ id: "S:Fuji", label: "Mount Fuji", sourceId: "S", properties: { k: "v" } }),
        node({ id: "S:Volcano", label: "Volcano", sourceId: "S", properties: { k: "v" } }),
      ],
      [{ key: "e1", attrs: { type: "instance of" }, source: "S:Fuji", target: "S:Volcano" }],
    );

    const triples = deriveSourceTriples(view, "S");
    expect(triples.find((t) => t.kind === "relation")).toMatchObject({
      predicate: "Instance Of",
    });
  });

  it("humanizes an underscore-separated edge type", () => {
    const view = graphView(
      [
        node({ id: "S:A", label: "A", sourceId: "S", properties: { k: "v" } }),
        node({ id: "S:B", label: "B", sourceId: "S", properties: { k: "v" } }),
      ],
      [{ key: "e1", attrs: { type: "subclass_of" }, source: "S:A", target: "S:B" }],
    );

    const triples = deriveSourceTriples(view, "S");
    expect(triples.find((t) => t.kind === "relation")).toMatchObject({
      predicate: "Subclass Of",
    });
  });

  it("humanizes the untyped-edge fallback to a stable, pinned value", () => {
    const view = graphView(
      [
        node({ id: "S:A", label: "A", sourceId: "S", properties: { k: "v" } }),
        node({ id: "S:B", label: "B", sourceId: "S", properties: { k: "v" } }),
      ],
      [{ key: "e1", attrs: {}, source: "S:A", target: "S:B" }],
    );

    const triples = deriveSourceTriples(view, "S");
    expect(triples.find((t) => t.kind === "relation")).toMatchObject({
      predicate: "Related To",
    });
  });
});

describe("triplesFromPayload — relation predicate humanization", () => {
  const payloadNode = (id: string) => ({ id, label: id, type: "Entity", properties: {} });

  it("humanizes a link's edge type the same way nodeTriples humanizes property names", () => {
    const triples = triplesFromPayload({
      nodes: [payloadNode("n1"), payloadNode("n2")],
      links: [{ id: "e1", source: "n1", target: "n2", type: "instance of" }],
    });

    expect(triples.find((t) => t.kind === "relation")).toMatchObject({
      predicate: "Instance Of",
    });
  });

  it("humanizes the untyped-link fallback to the same pinned value", () => {
    const triples = triplesFromPayload({
      nodes: [payloadNode("n1"), payloadNode("n2")],
      links: [{ id: "e1", source: "n1", target: "n2", type: null }],
    });

    expect(triples.find((t) => t.kind === "relation")).toMatchObject({
      predicate: "Related To",
    });
  });
});
