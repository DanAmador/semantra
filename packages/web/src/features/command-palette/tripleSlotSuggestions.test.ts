import { describe, expect, it } from "vitest";

import { tripleSlotSuggestions } from "./tripleSlotSuggestions";

import type { CommandCandidate } from "@/entities/query/command/text";

const entityCandidate = (id: string, label = id): CommandCandidate => ({
  id: `wikidata-search:${id}`,
  label,
  hint: id,
  group: "Structural",
  confidence: 0.97,
  program: { sourceText: label, statements: [] },
  commands: [{ family: "remote", proposal: {} as never }],
  diagnostics: [],
  chips: [{ kind: "query", label }],
  disabled: false,
});

const PHRASES = [
  "place of birth",
  "born in",
  "birth place",
  "birthplace",
  "occupation",
  "job",
  "country",
  "in country",
  "director",
  "directed by",
  "publication date",
  "year",
  "after",
  "before",
];

describe("tripleSlotSuggestions", () => {
  describe("subject slot", () => {
    it("when hasTripleIntent, passes the given entity candidates through untouched, then appends a `?` open-slot candidate", () => {
      const entities = [entityCandidate("Q5", "human"), entityCandidate("Q64", "Berlin")];
      const result = tripleSlotSuggestions({
        slot: "subject",
        draft: "hum",
        entityCandidates: entities,
        propertyPhrases: PHRASES,
        hasTripleIntent: true,
      });

      expect(result.slice(0, 2)).toEqual(entities);
      expect(result).toHaveLength(3);
      const last = result[2]!;
      expect(last.label).toContain("?");
      expect(last.id).toContain("open");
    });

    it("still appends `?` when there are no entity candidates yet", () => {
      const result = tripleSlotSuggestions({
        slot: "subject",
        draft: "",
        entityCandidates: [],
        propertyPhrases: PHRASES,
        hasTripleIntent: true,
      });
      expect(result).toHaveLength(1);
      expect(result[0]!.id).toBe("triple-open-subject");
    });

    // PG2: a plain entity search (no property phrase typed anywhere, no pill
    // committed yet) has no triple signal, so the `?` row (insider "slot"
    // vocabulary) is pure noise and must not render.
    it("PG2: suppresses the `?` row when hasTripleIntent is false (bare search, no triple signal)", () => {
      const entities = [entityCandidate("Q5", "human")];
      const result = tripleSlotSuggestions({
        slot: "subject",
        draft: "hum",
        entityCandidates: entities,
        propertyPhrases: PHRASES,
        hasTripleIntent: false,
      });
      expect(result).toEqual(entities);
      expect(result.some((c) => c.id.startsWith("triple-open-"))).toBe(false);
    });

    it("does not filter entity candidates itself (draft filtering already happened upstream)", () => {
      const entities = [entityCandidate("Q5", "human"), entityCandidate("Q1", "unrelated")];
      const result = tripleSlotSuggestions({
        slot: "subject",
        draft: "human",
        entityCandidates: entities,
        propertyPhrases: PHRASES,
        hasTripleIntent: true,
      });
      expect(result.slice(0, 2)).toEqual(entities);
    });

    it("open-slot candidate carries empty commands/statements (prefill, not a runnable row)", () => {
      const result = tripleSlotSuggestions({
        slot: "subject",
        draft: "",
        entityCandidates: [],
        propertyPhrases: PHRASES,
        hasTripleIntent: true,
      });
      const openCandidate = result[0]!;
      expect(openCandidate.commands).toEqual([]);
      expect(openCandidate.program.statements).toEqual([]);
    });
  });

  describe("object slot", () => {
    it("passes entity candidates through, then appends a `?` scoped to the object slot", () => {
      const entities = [entityCandidate("Q64", "Berlin")];
      const result = tripleSlotSuggestions({
        slot: "object",
        draft: "ber",
        entityCandidates: entities,
        propertyPhrases: PHRASES,
        hasTripleIntent: true,
      });
      expect(result[0]).toEqual(entities[0]);
      expect(result[1]!.id).toBe("triple-open-object");
    });

    // PG2: once a property phrase (or a committed pill) is already in the
    // query, the caret sitting in the object slot IS a real triple attempt
    // ("volcano country <caret>"), so the open-slot pick still belongs.
    it("PG2: still offers the `?` row for the object slot when hasTripleIntent is true", () => {
      const entities = [entityCandidate("Q64", "Berlin")];
      const result = tripleSlotSuggestions({
        slot: "object",
        draft: "",
        entityCandidates: entities,
        propertyPhrases: PHRASES,
        hasTripleIntent: true,
      });
      expect(result.some((c) => c.id === "triple-open-object")).toBe(true);
    });

    it("suppresses the `?` row for the object slot when hasTripleIntent is false", () => {
      const entities = [entityCandidate("Q64", "Berlin")];
      const result = tripleSlotSuggestions({
        slot: "object",
        draft: "ber",
        entityCandidates: entities,
        propertyPhrases: PHRASES,
        hasTripleIntent: false,
      });
      expect(result).toEqual(entities);
    });
  });

  describe("predicate slot", () => {
    it("returns every known phrase, longest-first, when the draft is empty", () => {
      const result = tripleSlotSuggestions({
        slot: "predicate",
        draft: "",
        entityCandidates: [],
        propertyPhrases: PHRASES,
        hasTripleIntent: true,
      });
      expect(result.map((c) => c.label)).toEqual(PHRASES);
    });

    it("filters phrases to those with a word starting with the draft, case-insensitively", () => {
      const result = tripleSlotSuggestions({
        slot: "predicate",
        draft: "PLAC",
        entityCandidates: [],
        propertyPhrases: PHRASES,
        hasTripleIntent: true,
      });
      expect(result.map((c) => c.label)).toEqual(["place of birth", "birth place"]);
    });

    it("matches a whole-word prefix anywhere in a multi-word phrase, not just the first word", () => {
      const result = tripleSlotSuggestions({
        slot: "predicate",
        draft: "birth",
        entityCandidates: [],
        propertyPhrases: PHRASES,
        hasTripleIntent: true,
      });
      // "place of birth" (3rd word), "birth place" (1st word), "birthplace" (whole word)
      expect(result.map((c) => c.label)).toEqual(["place of birth", "birth place", "birthplace"]);
    });

    it("does not match a mid-word substring (prefix only, not substring)", () => {
      const result = tripleSlotSuggestions({
        slot: "predicate",
        draft: "lace",
        entityCandidates: [],
        propertyPhrases: PHRASES,
        hasTripleIntent: true,
      });
      expect(result).toEqual([]);
    });

    it("returns no candidates when nothing matches", () => {
      const result = tripleSlotSuggestions({
        slot: "predicate",
        draft: "xyz",
        entityCandidates: [],
        propertyPhrases: PHRASES,
        hasTripleIntent: true,
      });
      expect(result).toEqual([]);
    });

    it("does not include entity candidates or an open-slot candidate", () => {
      const entities = [entityCandidate("Q5", "human")];
      const result = tripleSlotSuggestions({
        slot: "predicate",
        draft: "",
        entityCandidates: entities,
        propertyPhrases: PHRASES,
        hasTripleIntent: true,
      });
      expect(result.some((c) => c.id.startsWith("wikidata-search:"))).toBe(false);
      expect(result.some((c) => c.id.startsWith("triple-open-"))).toBe(false);
    });

    it("mints stable ids prefixed `triple-property-` carrying the phrase for Task 3 to splice", () => {
      const result = tripleSlotSuggestions({
        slot: "predicate",
        draft: "occupation",
        entityCandidates: [],
        propertyPhrases: PHRASES,
        hasTripleIntent: true,
      });
      expect(result).toHaveLength(1);
      const [candidate] = result;
      expect(candidate!.id).toBe("triple-property-occupation");
      expect(candidate!.label).toBe("occupation");
      expect(candidate!.program.sourceText).toBe("occupation");
    });

    it("carries empty commands/statements — a prefill row, not a runnable one", () => {
      const result = tripleSlotSuggestions({
        slot: "predicate",
        draft: "occupation",
        entityCandidates: [],
        propertyPhrases: PHRASES,
        hasTripleIntent: true,
      });
      expect(result[0]!.commands).toEqual([]);
      expect(result[0]!.program.statements).toEqual([]);
    });

    it("slugifies multi-word phrases into a stable, distinct id", () => {
      const result = tripleSlotSuggestions({
        slot: "predicate",
        draft: "",
        entityCandidates: [],
        propertyPhrases: ["place of birth", "publication date"],
        hasTripleIntent: true,
      });
      expect(result.map((c) => c.id)).toEqual([
        "triple-property-place-of-birth",
        "triple-property-publication-date",
      ]);
    });

    // Defensive backstop even with no `propertyVocabulary` supplied: an exact-text repeat must never mint two rows sharing one id.
    it("CK2: unique-by-id even when the SAME phrase text appears twice in propertyPhrases", () => {
      const result = tripleSlotSuggestions({
        slot: "predicate",
        draft: "",
        entityCandidates: [],
        propertyPhrases: ["occupation", "occupation", "job"],
        hasTripleIntent: true,
      });
      expect(result.map((c) => c.id)).toEqual(["triple-property-occupation", "triple-property-job"]);
      const ids = result.map((c) => c.id);
      expect(new Set(ids).size).toBe(ids.length);
    });

    // Alias fan-out: "place of birth"/"birth place"/"birthplace" are three different phrase strings for the same property; `propertyVocabulary` lets them collapse to one row keyed by `propertyId`.
    describe("CK3: propertyVocabulary dedupe", () => {
      const propertyVocabulary = [
        { phrase: "place of birth", propertyId: "P19", label: "place of birth" },
        { phrase: "born in", propertyId: "P19", label: "place of birth" },
        { phrase: "birth place", propertyId: "P19", label: "place of birth" },
        { phrase: "birthplace", propertyId: "P19", label: "place of birth" },
        { phrase: "occupation", propertyId: "P106", label: "occupation" },
        { phrase: "job", propertyId: "P106", label: "occupation" },
      ];

      it("collapses every alias of one property into ONE row, displaying the canonical label", () => {
        const result = tripleSlotSuggestions({
          slot: "predicate",
          draft: "",
          entityCandidates: [],
          propertyPhrases: PHRASES,
          propertyVocabulary,
          hasTripleIntent: true,
        });
        const placeOfBirthRows = result.filter((c) => c.id === "triple-property-place-of-birth");
        expect(placeOfBirthRows).toHaveLength(1);
        expect(placeOfBirthRows[0]!.label).toBe("place of birth");
        // Every alias's row is gone, only the canonical survives.
        expect(result.some((c) => c.label === "birth place")).toBe(false);
        expect(result.some((c) => c.label === "birthplace")).toBe(false);
        expect(result.some((c) => c.label === "born in")).toBe(false);
      });

      it("still lets an alias draft MATCH and surface the (deduped) canonical row", () => {
        // "birth" matches "birthplace" (and others) via matchesPropertyDraft,
        // but must resolve to the single canonical "place of birth" row, not
        // its own "birthplace" row.
        const result = tripleSlotSuggestions({
          slot: "predicate",
          draft: "birthp",
          entityCandidates: [],
          propertyPhrases: PHRASES,
          propertyVocabulary,
          hasTripleIntent: true,
        });
        expect(result.map((c) => c.label)).toEqual(["place of birth"]);
      });

      it("leaves phrases with no vocabulary mapping as their own row (falls back to the raw phrase)", () => {
        const result = tripleSlotSuggestions({
          slot: "predicate",
          draft: "direct",
          entityCandidates: [],
          propertyPhrases: PHRASES,
          propertyVocabulary,
          hasTripleIntent: true,
        });
        expect(result.map((c) => c.label)).toEqual(["director", "directed by"]);
      });
    });

    // PG7: rows the connector tagged with an affinity matching the committed subject's
    // kind (or the scene's kinds) rank first; everything else keeps its existing order.
    describe("PG7: affinity ranking", () => {
      const phrases = ["place of birth", "occupation", "country", "director", "publication date"];
      const vocabulary = [
        { phrase: "place of birth", propertyId: "P19", label: "place of birth", kinds: ["person"] },
        { phrase: "occupation", propertyId: "P106", label: "occupation", kinds: ["person"] },
        { phrase: "country", propertyId: "P17", label: "country", kinds: ["geo"] },
        { phrase: "director", propertyId: "P57", label: "director", kinds: ["creative-work"] },
        { phrase: "publication date", propertyId: "P577", label: "publication date", kinds: ["creative-work"] },
      ] as const;

      it("ranks the matching-affinity row first, keeping registration order within every tier", () => {
        const result = tripleSlotSuggestions({
          slot: "predicate",
          draft: "",
          entityCandidates: [],
          propertyPhrases: phrases,
          propertyVocabulary: vocabulary,
          affinityTerms: new Set(["volcano"]),
          hasTripleIntent: true,
        });
        expect(result.map((c) => c.label)).toEqual([
          "country",
          "place of birth",
          "occupation",
          "director",
          "publication date",
        ]);
      });

      it("falls back to registration order when affinityTerms is empty", () => {
        const result = tripleSlotSuggestions({
          slot: "predicate",
          draft: "",
          entityCandidates: [],
          propertyPhrases: phrases,
          propertyVocabulary: vocabulary,
          affinityTerms: new Set(),
          hasTripleIntent: true,
        });
        expect(result.map((c) => c.label)).toEqual([
          "place of birth",
          "occupation",
          "country",
          "director",
          "publication date",
        ]);
      });

      it("never changes the offered set of rows, only their order", () => {
        const ranked = tripleSlotSuggestions({
          slot: "predicate",
          draft: "",
          entityCandidates: [],
          propertyPhrases: phrases,
          propertyVocabulary: vocabulary,
          affinityTerms: new Set(["volcano"]),
          hasTripleIntent: true,
        });
        const unranked = tripleSlotSuggestions({
          slot: "predicate",
          draft: "",
          entityCandidates: [],
          propertyPhrases: phrases,
          propertyVocabulary: vocabulary,
          affinityTerms: new Set(),
          hasTripleIntent: true,
        });
        expect(new Set(ranked.map((c) => c.id))).toEqual(new Set(unranked.map((c) => c.id)));
      });

      it("a connector with no `kinds` annotations anywhere is unaffected by affinityTerms (unchanged behavior)", () => {
        const noKinds = vocabulary.map(({ phrase, propertyId, label }) => ({ phrase, propertyId, label }));
        const result = tripleSlotSuggestions({
          slot: "predicate",
          draft: "",
          entityCandidates: [],
          propertyPhrases: phrases,
          propertyVocabulary: noKinds,
          affinityTerms: new Set(["volcano"]),
          hasTripleIntent: true,
        });
        expect(result.map((c) => c.label)).toEqual([
          "place of birth",
          "occupation",
          "country",
          "director",
          "publication date",
        ]);
      });

      it("no affinityTerms argument at all (undefined) behaves like an empty set", () => {
        const result = tripleSlotSuggestions({
          slot: "predicate",
          draft: "",
          entityCandidates: [],
          propertyPhrases: phrases,
          propertyVocabulary: vocabulary,
          hasTripleIntent: true,
        });
        expect(result.map((c) => c.label)).toEqual([
          "place of birth",
          "occupation",
          "country",
          "director",
          "publication date",
        ]);
      });
    });
  });
});
