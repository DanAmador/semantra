import { describe, expect, it } from "vitest";

import { buildExpandPayload } from "./payload";
import { WIKIDATA_ENTITY_PREFIX, type SparqlRow } from "./sparql";

const CLASS_IDS: Record<string, string> = { human: "Q5", mathematician: "Q170790" };

const row = (qid: string, label: string, instanceLabel?: string): SparqlRow =>
  ({
    item: `${WIKIDATA_ENTITY_PREFIX}${qid}`,
    itemLabel: label,
    ...(instanceLabel
      ? { itemInstance: `${WIKIDATA_ENTITY_PREFIX}${CLASS_IDS[instanceLabel]}`, itemInstanceLabel: instanceLabel }
      : {}),
  }) as unknown as SparqlRow;

const placeOfBirth = { id: "P19", label: "place of birth" };
const berlin = { id: "Q64", label: "Berlin" };

describe("buildExpandPayload", () => {
  it("includes the anchor node", () => {
    const { nodes } = buildExpandPayload(
      [row("Q7259", "Ada Lovelace")],
      "run-1",
      "wd-1",
      berlin,
      placeOfBirth,
      "in"
    );
    const anchor = nodes.find((n) => n.id?.endsWith("Q64"));
    expect(anchor?.label).toBe("Berlin");
  });

  it("links every result item to the anchor, typed by the property", () => {
    const { links } = buildExpandPayload(
      [row("Q7259", "Ada Lovelace"), row("Q937", "Albert Einstein")],
      "run-1",
      "wd-1",
      berlin,
      placeOfBirth,
      "in"
    );
    expect(links).toHaveLength(2);
    expect(links.every((l) => l.type === "place of birth")).toBe(true);
  });

  it("direction in points result items at the anchor", () => {
    const { links } = buildExpandPayload(
      [row("Q7259", "Ada Lovelace")],
      "run-1",
      "wd-1",
      berlin,
      placeOfBirth,
      "in"
    );
    expect(links[0]!.source).toContain("Q7259");
    expect(links[0]!.target).toContain("Q64");
  });

  it("direction out points the anchor at result items", () => {
    const { links } = buildExpandPayload(
      [row("Q7259", "Ada Lovelace")],
      "run-1",
      "wd-1",
      berlin,
      placeOfBirth,
      "out"
    );
    expect(links[0]!.source).toContain("Q64");
    expect(links[0]!.target).toContain("Q7259");
  });

  it("never self-links a row whose id equals the anchor id", () => {
    const { nodes, links } = buildExpandPayload(
      [row("Q64", "Berlin"), row("Q7259", "Ada Lovelace")],
      "run-1",
      "wd-1",
      berlin,
      placeOfBirth,
      "in"
    );
    expect(links).toHaveLength(1);
    // The anchor node is still present exactly once (from the anchor seed, not the row).
    expect(nodes.filter((n) => n.id?.endsWith("Q64"))).toHaveLength(1);
  });

  // T7fix: expand results resolve a real `itemInstanceLabel` (mirroring
  // buildMatchPayload/buildPayloadFromRows) instead of being hard-coded `[]`,
  // which used to leave every expand node permanently `type: undefined`.
  it("types a result node from its resolved itemInstanceLabel", () => {
    const { nodes } = buildExpandPayload(
      [row("Q7259", "Ada Lovelace", "human")],
      "run-1",
      "wd-1",
      berlin,
      placeOfBirth,
      "in"
    );
    const result = nodes.find((n) => n.id?.endsWith("Q7259"));
    expect(result?.type).toBe("human");
    expect(result?.properties?.instanceOf).toEqual(["human"]);
    expect(result?.properties?.instanceOfIds).toEqual(["Q5"]);
  });

  it("accumulates multiple P31 rows for the same item into one instanceOf array", () => {
    const { nodes } = buildExpandPayload(
      [row("Q7259", "Ada Lovelace", "human"), row("Q7259", "Ada Lovelace", "mathematician")],
      "run-1",
      "wd-1",
      berlin,
      placeOfBirth,
      "in"
    );
    const result = nodes.find((n) => n.id?.endsWith("Q7259"));
    expect(result?.properties?.instanceOf).toEqual(["human", "mathematician"]);
  });

  it("leaves a result untyped when WDQS returns no P31 (no regression for missing data)", () => {
    const { nodes } = buildExpandPayload(
      [row("Q7259", "Ada Lovelace")],
      "run-1",
      "wd-1",
      berlin,
      placeOfBirth,
      "in"
    );
    const result = nodes.find((n) => n.id?.endsWith("Q7259"));
    expect(result?.type).toBeUndefined();
  });
});
