import { describe, expect, it } from "vitest";

import {
  committedSubjectKindTerm,
  kindsMatchAnyTerm,
  orderPropertyRowsByAffinity,
  predicateAffinityTerms,
} from "./predicateAffinity";

import type { CommandEntity } from "@/entities/query/command/text/queryTextTypes";

describe("committedSubjectKindTerm", () => {
  it("unwraps a `Label (Id)` ref to its plain label", () => {
    const query = "volcano (Q8072) ";
    expect(committedSubjectKindTerm(query, query.length)).toBe("volcano");
  });

  it("uses the bare word when the subject has no id yet (a type term)", () => {
    const query = "volcano ";
    expect(committedSubjectKindTerm(query, query.length)).toBe("volcano");
  });

  it("returns undefined for an empty subject side (property phrase with nothing before it)", () => {
    expect(committedSubjectKindTerm("director", 0)).toBeUndefined();
  });

  // Finding 3(b): the scene's own node kind is a REAL signal, not a guess from label text.
  // `CommandEntity.type` is the graph node's `type` attribute, which for Wikidata is the
  // entity's first "instance of" label (`wikidataConnector/payload.ts` `createNode`).
  describe("prefers the scene node's own kind when the subject is already in the scene", () => {
    const sceneEntities: CommandEntity[] = [
      { id: "demo-wikidata:Q7259", label: "Ada Lovelace", type: "human" },
      { id: "demo-wikidata:Q16990", label: "Mount Etna", type: "volcano" },
    ];

    it("joins a committed `Label (Id)` ref to the scene node and returns its kind", () => {
      const query = "Ada Lovelace (Q7259) ";
      expect(committedSubjectKindTerm(query, query.length, sceneEntities)).toBe("human");
    });

    it("joins a bare subject word to the scene node and returns its kind", () => {
      const query = "Mount Etna ";
      expect(committedSubjectKindTerm(query, query.length, sceneEntities)).toBe("volcano");
    });

    it("falls back to the printed label when the subject is not a scene node", () => {
      const query = "Ada Lovelace (Q7259) ";
      expect(committedSubjectKindTerm(query, query.length, [])).toBe("Ada Lovelace");
    });

    it("falls back to the printed label when the scene node carries no kind", () => {
      const query = "Ada Lovelace (Q7259) ";
      expect(
        committedSubjectKindTerm(query, query.length, [
          { id: "demo-wikidata:Q7259", label: "Ada Lovelace", type: null },
        ])
      ).toBe("Ada Lovelace");
    });
  });

  // #76 (audit F17): a pinned entity that is NOT on screen yet has no scene kind, so a
  // mathematician was offered director and publication date. The connector's own description
  // of the resolved entity is the next-best signal, read through the same affinity words.
  describe("reads the resolved entity's description when the scene doesn't know it (#76)", () => {
    const query = "Ada Lovelace (Q7259) ";

    it("reads a person off a Wikidata-style life span", () => {
      const descriptions = new Map([["Q7259", "English mathematician (1815–1852)"]]);
      expect(committedSubjectKindTerm(query, query.length, [], descriptions)).toBe("person");
      for (const description of [
        "King of the United Kingdom since 2022 (born 1948)",
        "Chinese philosopher (551–479 BC)",
        "Polish-French physicist and chemist (1867-1934)",
      ]) {
        expect(
          committedSubjectKindTerm(query, query.length, [], new Map([["Q7259", description]]))
        ).toBe("person");
      }
    });

    it("uses a description whose head noun is a kind word", () => {
      const film = "Blade Runner (Q184843) ";
      expect(
        committedSubjectKindTerm(film, film.length, [], new Map([["Q184843", "1982 film directed by Ridley Scott"]]))
      ).toBe("film");
    });

    // Review I3: the kind word must be the description's HEAD noun, and a person's occupation
    // outranks a work word earlier in the phrase ("film actress" is a person, not a film).
    const kindOf = (description: string) =>
      committedSubjectKindTerm(query, query.length, [], new Map([["Q7259", description]]));

    it.each([
      "American film actress (1926–1962)",
      "Japanese film director (1910–1998)",
      "Japanese film director",
      "American country singer-songwriter (1932–2003)",
      "English novelist",
      "Polish-French physicist and chemist (1867-1934)",
      "American politician (b. 1942)",
      "Flemish painter (c. 1450 – c. 1500)",
    ])("reads %s as a person", (description) => {
      expect(kindOf(description)).toBe("person");
    });

    it.each([
      "American television drama series (2008–2013)",
      "1999 studio album by Satyricon",
    ])("does not read %s as a person", (description) => {
      expect(kindOf(description)).not.toBe("person");
    });

    it("still prefers a scene kind that names a tag over the description", () => {
      expect(
        committedSubjectKindTerm(
          query,
          query.length,
          [{ id: "demo-wikidata:Q7259", label: "Ada Lovelace", type: "human" }],
          new Map([["Q7259", "1982 film"]])
        )
      ).toBe("human");
    });

    it("falls back to the label when the description says nothing about kind", () => {
      expect(
        committedSubjectKindTerm(query, query.length, [], new Map([["Q7259", "episode of In Our Time"]]))
      ).toBe("Ada Lovelace");
    });
  });
});

describe("kindsMatchAnyTerm", () => {
  it("matches when a term names one of the kinds", () => {
    expect(kindsMatchAnyTerm(["geo"], new Set(["volcano"]))).toBe(true);
  });

  it("does not match an unrelated kind", () => {
    expect(kindsMatchAnyTerm(["creative-work"], new Set(["volcano"]))).toBe(false);
  });

  it("is false when kinds is undefined, empty, or terms is empty", () => {
    expect(kindsMatchAnyTerm(undefined, new Set(["volcano"]))).toBe(false);
    expect(kindsMatchAnyTerm([], new Set(["volcano"]))).toBe(false);
    expect(kindsMatchAnyTerm(["geo"], new Set())).toBe(false);
  });

  // Finding 2: bare substring containment mis-ranked in user-visible ways. These are the
  // exact cases a user notices immediately — a company leading with "director", a laptop
  // leading with "place of birth".
  describe("matches whole words only, never a stray substring", () => {
    it("does not read `Facebook` as a creative work (`book`)", () => {
      expect(kindsMatchAnyTerm(["creative-work"], new Set(["facebook"]))).toBe(false);
    });

    it("does not read `Personal computer` as a person (`person`)", () => {
      expect(kindsMatchAnyTerm(["person"], new Set(["personal computer"]))).toBe(false);
    });

    it("does not read `Notebook`, `Cookbook`, or `Bookstore` as creative works", () => {
      for (const term of ["notebook", "cookbook", "bookstore"]) {
        expect(kindsMatchAnyTerm(["creative-work"], new Set([term]))).toBe(false);
      }
    });

    it("still matches a whole word inside a multi-word kind term", () => {
      expect(kindsMatchAnyTerm(["creative-work"], new Set(["feature film"]))).toBe(true);
      expect(kindsMatchAnyTerm(["geo"], new Set(["volcanic island"]))).toBe(true);
    });

    it("ignores an affinity tag no registry entry declares (an unknown tag matches nothing)", () => {
      expect(
        kindsMatchAnyTerm(["organization" as never], new Set(["organization"]))
      ).toBe(false);
    });
  });
});

describe("predicateAffinityTerms", () => {
  it("prefers the subject's own kind when known, even over scene kinds", () => {
    expect(predicateAffinityTerms("volcano", ["Film"])).toEqual(new Set(["volcano"]));
  });

  it("falls back to scene kinds (same signal rankWikidataHits uses) when there is no subject", () => {
    expect(predicateAffinityTerms(undefined, ["Volcano", "Film"])).toEqual(
      new Set(["volcano", "film"])
    );
  });

  it("falls back to an empty set (registration-order fallback) when neither is known", () => {
    expect(predicateAffinityTerms(undefined, [])).toEqual(new Set());
  });

  // Finding 3(a): "subject text is present" is NOT "subject kind is known". A committed
  // subject whose kind names no affinity tag contributes nothing to the ranking, so it must
  // FALL THROUGH to the scene-kinds tier rather than suppress it. This is the common case:
  // every real named entity (`Ada Lovelace`, `Mount Fuji`, `Krakatoa`) lands here unless the
  // scene already knows its node kind.
  describe("a present-but-unresolvable subject kind falls through instead of suppressing", () => {
    it("falls through to scene kinds for a named-entity subject that names no tag", () => {
      expect(predicateAffinityTerms("Ada Lovelace", ["Film"])).toEqual(new Set(["film"]));
    });

    it("falls through for `Krakatoa`, whose label happens to end in no kind word", () => {
      expect(predicateAffinityTerms("Krakatoa", ["Volcano"])).toEqual(new Set(["volcano"]));
    });

    it("falls all the way to the empty set when the scene has no kinds either", () => {
      expect(predicateAffinityTerms("Ada Lovelace", [])).toEqual(new Set());
    });

    it("does not fall through when the subject's kind IS resolvable", () => {
      expect(predicateAffinityTerms("human", ["Film"])).toEqual(new Set(["human"]));
    });
  });
});

describe("orderPropertyRowsByAffinity", () => {
  const row = (id: string, kinds?: readonly ("geo" | "person" | "creative-work")[]) => ({
    id,
    kinds,
  });

  // Pins the full ordering contract on an interleaved fixture: both tiers keep their
  // incoming relative order, and matching rows drawn from non-adjacent positions land
  // adjacent at the head. (This pins the two-tier partition; it cannot by itself distinguish
  // a spec-stable `Array.prototype.sort` keyed the same way — stability here is structural,
  // from two `filter` passes, not something a test can force.)
  // #76: three tiers. A row tagged for another kind (director, for a person) drops BELOW
  // an untagged, cross-kind row (country), not just below the matches.
  it("orders matching rows, then untagged rows, then rows tagged for another kind", () => {
    const rows = [
      row("a", ["creative-work"]),
      row("b", ["geo"]),
      row("c"),
      row("d", ["geo"]),
      row("e", ["person"]),
      row("f", ["geo"]),
    ];
    const result = orderPropertyRowsByAffinity(rows, new Set(["volcano"]));
    expect(result.map((r) => r.id)).toEqual(["b", "d", "f", "c", "a", "e"]);
  });

  it("is a no-op (registration order) when affinityTerms is empty", () => {
    const rows = [row("a", ["creative-work"]), row("b", ["geo"])];
    expect(orderPropertyRowsByAffinity(rows, new Set())).toEqual(rows);
  });

  it("never changes the set of rows, only their order", () => {
    const rows = [row("a", ["creative-work"]), row("b", ["geo"]), row("c")];
    const result = orderPropertyRowsByAffinity(rows, new Set(["volcano"]));
    expect(new Set(result.map((r) => r.id))).toEqual(new Set(rows.map((r) => r.id)));
  });
});
