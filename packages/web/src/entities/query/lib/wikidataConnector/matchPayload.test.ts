import { describe, expect, it } from "vitest";

import { buildMatchPayload } from "./payload";
import { WIKIDATA_ENTITY_PREFIX, type SparqlRow } from "./sparql";

import type { MatchPredicate } from "@/entities/query/model/remoteQuery";

const row = (qid: string, label: string): SparqlRow =>
  ({
    item: `${WIKIDATA_ENTITY_PREFIX}${qid}`,
    itemLabel: label,
  }) as unknown as SparqlRow;

/**
 * A `find <type> where …` result must carry its type.
 *
 * This had no test at all, which is how it shipped: `buildMatchPayload` passed
 * `[]` for `instanceLabels`, so every match node landed `type: undefined` and the
 * scene rendered 80 identical gray spheres — while seed/expand, which resolve
 * their own `instanceOf`, came back coloured. The type never needed fetching: the
 * compiled SPARQL constrains `?item wdt:P31 wd:<type>`, so it is true of every row
 * by construction.
 */
describe("buildMatchPayload", () => {
  it("types every node with the type the query matched on", () => {
    const payload = buildMatchPayload(
      [row("Q42", "Douglas Adams"), row("Q7259", "Ada Lovelace")],
      "run-1",
      "wd-1",
      "human"
    );

    expect(payload.nodes).toHaveLength(2);
    for (const node of payload.nodes) {
      // `type` is what the scene colours by — undefined here is the gray-blob bug.
      expect(node.type).toBe("human");
      expect(node.properties?.instanceOf).toEqual(["human"]);
    }
    expect(payload.nodes.map((node) => node.label)).toEqual([
      "Douglas Adams",
      "Ada Lovelace",
    ]);
  });

  it("leaves the type absent rather than inventing one when the caller has none", () => {
    const payload = buildMatchPayload([row("Q42", "Douglas Adams")], "run-1", "wd-1");

    expect(payload.nodes[0]!.type).toBeUndefined();
    expect(payload.nodes[0]!.properties?.instanceOf).toEqual([]);
  });

  it("dedupes repeated rows for one entity", () => {
    // A match with several filters can bind the same ?item more than once.
    const payload = buildMatchPayload(
      [row("Q42", "Douglas Adams"), row("Q42", "Douglas Adams")],
      "run-1",
      "wd-1",
      "human"
    );

    expect(payload.nodes).toHaveLength(1);
    expect(payload.links).toEqual([]);
  });

  describe("value anchors", () => {
    const berlin = { id: "P19", label: "place of birth" };
    const predicates: MatchPredicate[] = [
      { kind: "entity", property: berlin, value: { id: "Q64", label: "Berlin" } },
    ];

    it("imports the filter value as an anchor node", () => {
      const { nodes } = buildMatchPayload(
        [row("Q7259", "Ada Lovelace"), row("Q937", "Albert Einstein")],
        "run-1",
        "wd-1",
        "human",
        predicates
      );
      const anchor = nodes.find((n) => n.id?.endsWith("Q64"));
      expect(anchor?.label).toBe("Berlin");
      // and the matched items are still present, type-stamped
      expect(nodes.filter((n) => n.id?.endsWith("Q7259") || n.id?.endsWith("Q937"))).toHaveLength(2);
    });

    it("links every matched item to the anchor via the property", () => {
      const { links } = buildMatchPayload(
        [row("Q7259", "Ada Lovelace"), row("Q937", "Albert Einstein")],
        "run-1",
        "wd-1",
        "human",
        predicates
      );
      expect(links).toHaveLength(2);
      expect(links.map((l) => l.type)).toEqual(["place of birth", "place of birth"]);
      expect(links.map((l) => l.source.match(/Q\d+/)?.[0]).sort()).toEqual(["Q7259", "Q937"]);
      expect(links.every((l) => l.target.includes("Q64"))).toBe(true);
    });

    it("adds no anchor for a numeric predicate", () => {
      const numeric: MatchPredicate[] = [
        { kind: "number", property: { id: "P577", label: "publication date" }, op: ">", value: 1990 },
      ];
      const { nodes, links } = buildMatchPayload(
        [row("Q7259", "Ada Lovelace"), row("Q937", "Albert Einstein")],
        "run-1",
        "wd-1",
        "film",
        numeric
      );
      expect(links).toHaveLength(0);
      expect(nodes).toHaveLength(2); // only the matched items, no anchor
    });

    it("is unchanged when no predicates are passed (back-compat)", () => {
      const { nodes, links } = buildMatchPayload(
        [row("Q7259", "Ada Lovelace"), row("Q937", "Albert Einstein")],
        "run-1",
        "wd-1",
        "human"
      );
      expect(links).toHaveLength(0);
      expect(nodes).toHaveLength(2);
    });
  });
});
