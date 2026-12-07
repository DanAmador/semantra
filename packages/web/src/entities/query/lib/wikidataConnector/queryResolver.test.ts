import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./search", () => ({ searchWikidataResolvedEntities: vi.fn() }));
const { searchWikidataResolvedEntities } = await import("./search");
const searchMock = vi.mocked(searchWikidataResolvedEntities);

import {
  resolveProperty,
  resolveWikidataMatchTerms,
  resolveWikidataTripleTerms,
  WIKIDATA_PROPERTY_PHRASES,
} from "./queryResolver";

const INDEX = [
  { id: "Q5", label: "human" },
  { id: "Q64", label: "Berlin" },        // the German capital
  { id: "Q821244", label: "Berlin" },    // a same-label decoy (Berlin, New Hampshire)
  { id: "Q901", label: "scientist" },
  { id: "Q7259", label: "Ada Lovelace" },
];

beforeEach(() => {
  searchMock.mockReset();
  searchMock.mockImplementation(async (query: string) => {
    const q = query.trim().toLowerCase();
    const byId = INDEX.find((e) => e.id.toLowerCase() === q);
    if (byId) return [byId];                       // id-probe: exact entity first
    return INDEX.filter((e) => e.label.toLowerCase() === q);
  });
});

describe("resolveWikidataMatchTerms id-pinning", () => {
  it("pins the type ref by id", async () => {
    const r = await resolveWikidataMatchTerms({ type: "human (Q5)", filters: [] });
    expect(r.type).toEqual({ id: "Q5", label: "human" });
    expect(searchMock).toHaveBeenCalledWith("Q5");
    expect(r.unresolved).toEqual([]);
  });

  it("pins a filter value ref to the CHOSEN same-label id (the disambiguation bug, closed)", async () => {
    const r = await resolveWikidataMatchTerms({
      type: "human (Q5)",
      filters: [{ field: "birthplace", value: "Berlin (Q821244)" }],
    });
    expect(r.predicates).toEqual([
      { kind: "entity", property: { id: "P19", label: "place of birth" }, value: { id: "Q821244", label: "Berlin" } },
    ]);
    expect(searchMock).toHaveBeenCalledWith("Q821244");
    expect(r.unresolved).toEqual([]);
  });

  it("still resolves a bare label (no ref) via the fallback — first hit", async () => {
    const r = await resolveWikidataMatchTerms({
      type: "human", filters: [{ field: "birthplace", value: "Berlin" }],
    });
    expect(r.predicates[0]).toMatchObject({ value: { id: "Q64" } });
  });

  it("an unconfirmable ref id falls back to label resolution, then unresolved", async () => {
    const r = await resolveWikidataMatchTerms({
      type: "human", filters: [{ field: "birthplace", value: "Nowhere (Q0)" }],
    });
    expect(r.unresolved).toContainEqual({ role: "entity", text: "Nowhere (Q0)" });
  });
});

describe("resolveWikidataTripleTerms — pinned slot rule (structural type-first)", () => {
  it("splits on the property pivot and resolves subject/object (untyped subject-open)", async () => {
    const r = await resolveWikidataTripleTerms({ text: "? place of birth Berlin" });
    expect(r.property).toEqual({ id: "P19", label: "place of birth" });
    expect(r.subject).toEqual({ kind: "any" });
    expect(r.object).toEqual({ kind: "entity", entity: { id: "Q64", label: "Berlin" } });
    expect(r.openSlot).toBe("subject");
    expect(r.unresolved).toEqual([]);
  });
  it("reads a bare-word subject with a bound object as a TYPE (type-first ruling)", async () => {
    const r = await resolveWikidataTripleTerms({ text: "human place of birth Berlin" });
    expect(r.subject).toEqual({ kind: "type", entity: { id: "Q5", label: "human" } });
    expect(r.openSlot).toBe("subject");
  });
  it("reads a ref'd subject with a bound object as a pinned TYPE (disambiguation writes this shape)", async () => {
    const r = await resolveWikidataTripleTerms({ text: "human (Q5) place of birth Berlin (Q64)" });
    expect(r.subject).toEqual({ kind: "type", entity: { id: "Q5", label: "human" } });
  });
  it("reads the subject as an ENTITY when the object is open (S P ?)", async () => {
    const r = await resolveWikidataTripleTerms({ text: "Ada Lovelace (Q7259) place of birth ?" });
    expect(r.subject).toEqual({ kind: "entity", entity: { id: "Q7259", label: "Ada Lovelace" } });
    expect(r.object).toEqual({ kind: "any" });
    expect(r.openSlot).toBe("object");
  });
  it("is not a triple when no known property phrase is present", async () => {
    const r = await resolveWikidataTripleTerms({ text: "Ada Lovelace Berlin" });
    expect(r.property).toBeUndefined();
  });
  it("rejects a doubly-open triple (? P ?)", async () => {
    const r = await resolveWikidataTripleTerms({ text: "? place of birth ?" });
    expect(r.openSlot).toBeUndefined();
  });
  it("pushes an unresolvable slot to unresolved", async () => {
    const r = await resolveWikidataTripleTerms({ text: "? place of birth Xzzqk" });
    expect(r.unresolved).toContainEqual({ role: "entity", text: "Xzzqk" });
  });
});

describe("CK2 — WIKIDATA_PROPERTY_PHRASES carries no duplicate phrase", () => {
  it("never repeats the same phrase (case-insensitive) — the exact 'occupation'/'country'/'director' self-aliasing that produced two identical triple-property-<slug> React keys", () => {
    const lower = WIKIDATA_PROPERTY_PHRASES.map((phrase) => phrase.trim().toLowerCase());
    expect(new Set(lower).size).toBe(lower.length);
    // Pin the three concrete offenders the live audit hit (18 warnings).
    for (const phrase of ["occupation", "country", "director"]) {
      expect(lower.filter((p) => p === phrase)).toHaveLength(1);
    }
  });

  it("stays sorted longest-first (the pivot's own invariant) after deduping", () => {
    for (let i = 1; i < WIKIDATA_PROPERTY_PHRASES.length; i += 1) {
      expect(WIKIDATA_PROPERTY_PHRASES[i - 1]!.length).toBeGreaterThanOrEqual(
        WIKIDATA_PROPERTY_PHRASES[i]!.length
      );
    }
  });
});

describe("CK3 — resolveProperty (exported canonical-label lookup)", () => {
  it("maps every alias of an aliased property to the SAME canonical label", () => {
    expect(resolveProperty("place of birth")?.label).toBe("place of birth");
    expect(resolveProperty("birth place")?.label).toBe("place of birth");
    expect(resolveProperty("birthplace")?.label).toBe("place of birth");
    expect(resolveProperty("born in")?.label).toBe("place of birth");
  });

  it("maps a self-aliasing label (the CK2 offenders) to itself, not undefined", () => {
    expect(resolveProperty("occupation")?.label).toBe("occupation");
    expect(resolveProperty("country")?.label).toBe("country");
    expect(resolveProperty("director")?.label).toBe("director");
  });

  it("returns undefined for text that isn't a known property phrase", () => {
    expect(resolveProperty("banana")).toBeUndefined();
  });
});
