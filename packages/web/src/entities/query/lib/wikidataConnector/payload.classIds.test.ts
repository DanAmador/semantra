import { beforeEach, describe, expect, it, vi } from "vitest";

import { buildBfsPathPayload, buildExpandPayload, buildMatchPayload, buildMultiHopPayload, buildPayload, buildSeedPayload } from "./payload";
import { WIKIDATA_ENTITY_PREFIX, type SparqlRow } from "./sparql";

vi.mock("./identity", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./identity")>()),
  resolvePathLabels: vi.fn(async () => new Map([["Q5", "human"]])),
}));

const ent = (id: string) => `${WIKIDATA_ENTITY_PREFIX}${id}`;

/** Nodes and links keep Wikidata's own ids (Q5, P50) beside the names, on every fetch path. */
describe("Wikidata class and property ids", () => {
  // A work whose author (P50) is Marie Curie, a human (Q5); Marie Curie is also a woman (Q6581072).
  const neighborRows = (): SparqlRow[] => [
    { item: ent("Q1"), prop: ent("P50"), propLabel: "author", neighbor: ent("Q7186"), neighborLabel: "Marie Curie", neighborInstance: ent("Q5"), neighborInstanceLabel: "human", direction: "out" },
    { item: ent("Q1"), prop: ent("P50"), propLabel: "author", neighbor: ent("Q7186"), neighborLabel: "Marie Curie", neighborInstance: ent("Q5"), neighborInstanceLabel: "human", direction: "out" },
  ];

  it("expand (one hop): human is Q5, the author link is P50", () => {
    const { nodes, links } = buildPayload(neighborRows(), "Q1", "run", "wd");
    const curie = nodes.find((n) => n.label === "Marie Curie")!;
    expect(curie.type).toBe("human");
    expect(curie.properties?.instanceOf).toEqual(["human"]);
    expect(curie.properties?.instanceOfIds).toEqual(["Q5"]);
    expect(links[0]!.type).toBe("author");
    expect(links[0]!.properties?.wikidataPropertyId).toBe("P50");
  });

  it("expand (multi-hop): same ids", () => {
    const { nodes, links } = buildMultiHopPayload(neighborRows(), "run", "wd");
    expect(nodes[0]!.properties?.instanceOfIds).toEqual(["Q5"]);
    expect(links[0]!.properties?.wikidataPropertyId).toBe("P50");
  });

  it("expand (triple form): ids from the row's own instance", () => {
    const rows = [{ item: ent("Q7186"), itemLabel: "Marie Curie", itemInstance: ent("Q5"), itemInstanceLabel: "human" }] as SparqlRow[];
    const { nodes, links } = buildExpandPayload(rows, "run", "wd", { id: "Q1", label: "A work" }, { id: "P50", label: "author" }, "in");
    expect(nodes.find((n) => n.label === "Marie Curie")?.properties?.instanceOfIds).toEqual(["Q5"]);
    expect(links[0]!.properties?.wikidataPropertyId).toBe("P50");
  });

  it("match: the matched type's id rides along", () => {
    const rows = [{ item: ent("Q7186"), itemLabel: "Marie Curie" }] as SparqlRow[];
    const { nodes } = buildMatchPayload(rows, "run", "wd", "human", [], "Q5");
    expect(nodes[0]!.type).toBe("human");
    expect(nodes[0]!.properties?.instanceOfIds).toEqual(["Q5"]);
    expect(buildMatchPayload(rows, "run", "wd", "human").nodes[0]!.properties?.instanceOfIds).toEqual([]);
  });

  it("path: class ids come with the instance lookup", () => {
    const { nodes, links } = buildBfsPathPayload(
      { nodes: ["Q1", "Q7186"], edges: [{ subj: "Q1", obj: "Q7186", prop: "P50" }] } as never,
      new Map([["Q7186", "Marie Curie"], ["P50", "author"]]),
      new Map([["Q7186", [{ id: "Q5", label: "human" }]]]),
      "wd",
      "run"
    );
    const curie = nodes.find((n) => n.label === "Marie Curie")!;
    expect(curie.type).toBe("human");
    expect(curie.properties?.instanceOfIds).toEqual(["Q5"]);
    expect(links[0]!.properties?.wikidataPropertyId).toBe("P50");
  });

  describe("search / seed", () => {
    beforeEach(() => {
      vi.stubGlobal("fetch", vi.fn(async () => ({
        ok: true,
        json: async () => ({
          entities: { Q7186: { labels: { en: { value: "Marie Curie" } }, claims: { P31: [{ mainsnak: { datavalue: { value: { id: "Q5" } } } }] } } },
        }),
      })));
    });

    it("a fetched Marie Curie is a human with class id Q5", async () => {
      const { nodes } = await buildSeedPayload("Q7186", "run", "wd");
      expect(nodes[0]!.type).toBe("human");
      expect(nodes[0]!.properties?.instanceOfIds).toEqual(["Q5"]);
    });
  });
});
