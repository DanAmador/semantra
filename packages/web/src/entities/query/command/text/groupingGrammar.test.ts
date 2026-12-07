import { describe, expect, it } from "vitest";

import {
  groupingKeyOptions,
  isGroupingCommandShaped,
  parseGroupingText,
  printGrouping,
  printGroupingKey,
  resolveGroupingKeyWord,
} from "./groupingGrammar";

import { all, byKind, derive, filter } from "@/entities/query/model/derivedQuery";
import {
  GROUPING_ALGORITHMS,
  type GroupingKeyVocabulary,
} from "@/entities/query/model/grouping";

const VOCABULARY: GroupingKeyVocabulary = {
  fields: [
    { field: "community", distinct: 73, covered: 392 },
    { field: "kind", distinct: 4, covered: 393 },
  ],
  relations: [
    { relation: "contains", count: 98, containment: true },
    { relation: "method", count: 135, containment: true },
    { relation: "calls", count: 195, containment: false },
  ],
  folder: { pathField: "source_file", folderCount: 11 },
  algorithms: GROUPING_ALGORITHMS,
};

const errorsOf = (text: string): string[] =>
  (parseGroupingText(text)?.diagnostics ?? [])
    .filter((d) => d.severity === "error")
    .map((d) => d.message);

describe("parseGroupingText: the group by grammar", () => {
  it("ignores text that does not lead with the group verb", () => {
    expect(parseGroupingText("highlight all")).toBeNull();
    expect(parseGroupingText("grouping by folder")).toBeNull();
    expect(parseGroupingText("find groups")).toBeNull();
  });

  it("reads one key", () => {
    expect(parseGroupingText("group by folder")).toMatchObject({
      keyWords: ["folder"],
      hasBy: true,
      diagnostics: [],
    });
    expect(parseGroupingText("group by folder")?.scope).toBeUndefined();
  });

  it("reads nested keys joined by then, keeping each word as typed", () => {
    expect(parseGroupingText("Group By Folder Then Community")?.keyWords).toEqual([
      "Folder",
      "Community",
    ]);
    expect(parseGroupingText("group by folder then community then louvain")?.keyWords).toEqual([
      "folder",
      "community",
      "louvain",
    ]);
    expect(parseGroupingText("group by folder then communities")?.keyWords).toEqual(["folder", "communities"]);
  });

  it("reads a quoted key with a space in it", () => {
    expect(parseGroupingText('group by "file type"')?.keyWords).toEqual(["file type"]);
  });

  it("reads a scope in front: kind is the node kind, anything else a condition", () => {
    expect(parseGroupingText("group [kind = code] by folder")?.scope).toEqual(byKind("code"));
    expect(parseGroupingText("group [kind = code, community = 3] by folder")?.scope).toEqual(
      derive(byKind("code"), [filter("community", "=", "3")])
    );
    expect(
      parseGroupingText('group [community_name = "EPUB Bible Import"] by folder')?.scope
    ).toEqual(derive(all(), [filter("community_name", "=", "EPUB Bible Import")]));
  });

  it("explains bad input in plain words", () => {
    expect(errorsOf("group")).toEqual(['Add "by" and a key, like group by folder.']);
    expect(errorsOf("group community")).toEqual(['Add "by" and a key, like group by folder.']);
    expect(errorsOf("group by")).toEqual(['Name a key after "by", like folder or communities.']);
    expect(errorsOf("group by folder then")).toEqual(['Name a key after "then".']);
    expect(errorsOf("group [kind = code by folder")).toEqual(['Close the scope with "]".']);
    expect(errorsOf("group [] by folder")).toEqual([
      "Put a condition in the scope, like [kind = code].",
    ]);
    expect(errorsOf("group [kind] by folder")).toEqual([
      "Write the scope as a condition, like [kind = code].",
    ]);
    expect(errorsOf("group by folder community")).toEqual([
      'Put "then" between keys, like group by folder then communities.',
    ]);
    expect(errorsOf("group by folder then Folder")).toEqual([
      'Each key can be used once, and "folder" is there twice.',
    ]);
  });

  it("never writes an em dash in its messages", () => {
    for (const text of ["group", "group by", "group by folder then", "group [x by y", "group [] by a"]) {
      for (const message of errorsOf(text)) expect(message).not.toMatch(/—/);
    }
  });
});

describe("isGroupingCommandShaped", () => {
  it("is true only once the text reads group … by", () => {
    expect(isGroupingCommandShaped("group by folder")).toBe(true);
    expect(isGroupingCommandShaped("group [kind = code] by folder")).toBe(true);
    expect(isGroupingCommandShaped("  GROUP BY")).toBe(true);
    // A name that happens to start with the word stays a name to search for.
    expect(isGroupingCommandShaped("Group of Seven")).toBe(false);
    expect(isGroupingCommandShaped("group")).toBe(false);
    expect(isGroupingCommandShaped("grouping by folder")).toBe(false);
  });
});

describe("resolveGroupingKeyWord: every key type against the vocabulary", () => {
  it("resolves folder and its aliases", () => {
    for (const word of ["folder", "Folders", "path", "dir"]) {
      expect(resolveGroupingKeyWord(word, VOCABULARY)).toEqual({
        resolution: "exact",
        key: { kind: "folder" },
      });
    }
  });

  it("resolves a category field, any case, and the plural of a field that is not Communities", () => {
    for (const word of ["community", "Community", "COMMUNITY"]) {
      expect(resolveGroupingKeyWord(word, VOCABULARY)).toEqual({
        resolution: "exact",
        key: { kind: "field", field: "community" },
      });
    }
    expect(resolveGroupingKeyWord("kinds", VOCABULARY)).toEqual({
      resolution: "exact",
      key: { kind: "field", field: "kind" },
    });
    expect(resolveGroupingKeyWord("type", VOCABULARY)).toEqual({
      resolution: "exact",
      key: { kind: "field", field: "kind" },
    });
  });

  it("resolves a containment relation, and containment to the first one", () => {
    expect(resolveGroupingKeyWord("contains", VOCABULARY)).toEqual({
      resolution: "exact",
      key: { kind: "relation", relation: "contains" },
    });
    expect(resolveGroupingKeyWord("method", VOCABULARY)).toEqual({
      resolution: "exact",
      key: { kind: "relation", relation: "method" },
    });
    expect(resolveGroupingKeyWord("containment", VOCABULARY)).toEqual({
      resolution: "exact",
      key: { kind: "relation", relation: "contains" },
    });
  });

  // Ticket 048: `communities` is the word a person types for the Louvain key, `louvain` still
  // parses, and `community`, singular, stays the Graphify field of that name.
  it("resolves communities, and louvain as its alias, to the one stored key", () => {
    for (const word of ["communities", "Communities", "COMMUNITIES", "louvain", "Louvain", "cluster", "clusters"]) {
      expect(resolveGroupingKeyWord(word, VOCABULARY)).toEqual({
        resolution: "exact",
        key: { kind: "algorithm", algorithm: "louvain" },
      });
      expect(resolveGroupingKeyWord(word, undefined)).toEqual({
        resolution: "exact",
        key: { kind: "algorithm", algorithm: "louvain" },
      });
    }
  });

  it("tells the algorithm from the field: communities is the algorithm even where the data has a community field", () => {
    expect(VOCABULARY.fields.some((entry) => entry.field === "community")).toBe(true);
    expect(resolveGroupingKeyWord("communities", VOCABULARY)).toMatchObject({ key: { kind: "algorithm" } });
    expect(resolveGroupingKeyWord("community", VOCABULARY)).toMatchObject({ key: { kind: "field", field: "community" } });
    // Without the field, a typed `community` is not taken for the algorithm: it is offered, never run.
    const noField = { ...VOCABULARY, fields: VOCABULARY.fields.filter((entry) => entry.field !== "community") };
    expect(resolveGroupingKeyWord("community", noField).resolution).toBe("fuzzy");
  });

  it("offers Communities for a typo of either of its words, never resolving it on its own", () => {
    for (const word of ["communites", "louvian"]) {
      const typo = resolveGroupingKeyWord(word, VOCABULARY);
      expect(typo.resolution).toBe("fuzzy");
      expect(typo.resolution === "fuzzy" && typo.options[0]).toEqual({ kind: "algorithm", algorithm: "louvain" });
    }
  });

  it("prints the algorithm as communities and reads both words back to the same stored key", () => {
    const key = { kind: "algorithm", algorithm: "louvain" } as const;
    expect(printGroupingKey(key)).toBe("communities");
    expect(printGrouping({ keys: [{ kind: "folder" }, key] })).toBe("group by folder then communities");
    for (const text of ["group by communities", "group by louvain"]) {
      const parsed = parseGroupingText(text)!;
      expect(parsed.diagnostics).toEqual([]);
      expect(resolveGroupingKeyWord(parsed.keyWords[0]!, VOCABULARY)).toEqual({ resolution: "exact", key });
    }
    // Printed, then parsed, then printed: the same text, and the stored key never changes.
    const printed = printGrouping({ keys: [key] });
    const reparsed = resolveGroupingKeyWord(parseGroupingText(printed)!.keyWords[0]!, VOCABULARY);
    expect(reparsed).toEqual({ resolution: "exact", key });
    expect(printGrouping({ keys: [(reparsed as { key: typeof key }).key] })).toBe(printed);
  });

  it("resolves components and k-core (#126)", () => {
    expect(resolveGroupingKeyWord("clusters", VOCABULARY)).toEqual({
      resolution: "exact",
      key: { kind: "algorithm", algorithm: "louvain" },
    });
    expect(resolveGroupingKeyWord("components", VOCABULARY)).toEqual({
      resolution: "exact",
      key: { kind: "algorithm", algorithm: "components" },
    });
    expect(resolveGroupingKeyWord("k-core", VOCABULARY)).toEqual({
      resolution: "exact",
      key: { kind: "algorithm", algorithm: "k-core" },
    });
    expect(resolveGroupingKeyWord("kcore", VOCABULARY)).toEqual({
      resolution: "exact",
      key: { kind: "algorithm", algorithm: "k-core" },
    });
  });

  it("offers a close key for a typo but never resolves it on its own", () => {
    const typo = resolveGroupingKeyWord("comunity", VOCABULARY);
    expect(typo.resolution).toBe("fuzzy");
    expect(typo.resolution === "fuzzy" && typo.options[0]).toEqual({
      kind: "field",
      field: "community",
    });
    const prefix = resolveGroupingKeyWord("fol", VOCABULARY);
    expect(prefix.resolution === "fuzzy" && prefix.options[0]).toEqual({ kind: "folder" });
  });

  it("names the keys it has when a word matches nothing", () => {
    expect(resolveGroupingKeyWord("zzz", VOCABULARY)).toEqual({
      resolution: "unknown",
      message: 'No key called "zzz". Try folder, community or kind.',
    });
  });

  it("refuses folder when no node carries a path", () => {
    expect(resolveGroupingKeyWord("folder", { ...VOCABULARY, folder: null })).toEqual({
      resolution: "unavailable",
      key: { kind: "folder" },
      message: "These nodes have no file paths, so there are no folders to group by.",
    });
  });
});

describe("resolveGroupingKeyWord without a vocabulary", () => {
  // A parse with no data at hand (the Query Explorer composer's warning line) must not claim
  // "no file paths": it takes each word at its face value and leaves checking to the palette.
  it("takes each word at its face value", () => {
    expect(resolveGroupingKeyWord("folder", undefined)).toEqual({
      resolution: "exact",
      key: { kind: "folder" },
    });
    expect(resolveGroupingKeyWord("community", undefined)).toEqual({
      resolution: "exact",
      key: { kind: "field", field: "community" },
    });
    expect(resolveGroupingKeyWord("components", undefined).resolution).toBe("exact");
    expect(groupingKeyOptions(undefined).map(printGroupingKey)).toEqual(["folder", "communities", "components", "k-core", "queries"]);
  });
});

describe("groupingKeyOptions", () => {
  it("lists folder, the fields, the algorithms, then the relations with containment first", () => {
    expect(groupingKeyOptions(VOCABULARY).map(printGroupingKey)).toEqual([
      "folder",
      "community",
      "kind",
      "communities",
      "components",
      "k-core",
      "contains",
      "method",
      "calls",
      "queries",
    ]);
  });
});

describe("printGrouping", () => {
  it("prints the canonical text, scope first", () => {
    expect(printGrouping({ keys: [{ kind: "folder" }] })).toBe("group by folder");
    expect(
      printGrouping({
        keys: [{ kind: "folder" }, { kind: "field", field: "community" }],
        scope: byKind("code"),
      })
    ).toBe("group [kind = code] by folder then community");
    expect(
      printGrouping({
        keys: [{ kind: "algorithm", algorithm: "louvain" }],
        scope: derive(byKind("code"), [filter("community_name", "=", "EPUB Bible Import")]),
      })
    ).toBe('group [kind = code, community_name = "EPUB Bible Import"] by communities');
    expect(printGrouping({ keys: [{ kind: "field", field: "file type" }] })).toBe(
      'group by "file type"'
    );
  });

  it("round-trips through the parser", () => {
    for (const text of [
      "group by folder",
      "group by folder then community",
      "group [kind = code] by folder",
      'group [community_name = "EPUB Bible Import", kind = code] by contains then method',
    ]) {
      const parsed = parseGroupingText(text)!;
      const keys = parsed.keyWords.map((word) => {
        const resolved = resolveGroupingKeyWord(word, VOCABULARY);
        if (resolved.resolution !== "exact") throw new Error(word);
        return resolved.key;
      });
      expect(printGrouping({ keys, ...(parsed.scope ? { scope: parsed.scope } : {}) })).toBe(
        text.replace(
          '[community_name = "EPUB Bible Import", kind = code]',
          '[kind = code, community_name = "EPUB Bible Import"]'
        )
      );
    }
  });
});

describe("Bands in the grammar (#211)", () => {
  it("reads a Bands phrase after a key's word, and keeps the word alone", () => {
    const parsed = parseGroupingText("group by size in 4 bands then lines in 3 equal-count bands")!;
    expect(parsed.diagnostics).toEqual([]);
    expect(parsed.keyWords).toEqual(["size", "lines"]);
    expect(parsed.keyBands).toEqual([{ count: 4 }, { count: 3, method: "equal-counts" }]);
    // Equal width said out loud is the default; a key with no phrase has none.
    expect(parseGroupingText("group by folder then size in 5 equal-width bands")!.keyBands).toEqual([null, { count: 5 }]);
    expect(parseGroupingText("group by folder")!.keyBands).toBeUndefined();
  });

  it("explains a Bands phrase that is not whole, or a count outside 2 to 10", () => {
    expect(errorsOf("group by size in")).toEqual(["Write Bands after the number, like size in 4 bands."]);
    expect(errorsOf("group by size in many bands")).toEqual(["Write Bands after the number, like size in 4 bands."]);
    expect(errorsOf("group by size in 4 fuzzy bands")).toEqual(["Write Bands after the number, like size in 4 bands."]);
    expect(errorsOf("group by size in 1 bands")).toEqual(["Split a number into 2 to 10 Bands."]);
    expect(errorsOf("group by size in 11 bands")).toEqual(["Split a number into 2 to 10 Bands."]);
    // Two bare words are still two keys missing a then.
    expect(errorsOf("group by folder community")).toEqual(['Put "then" between keys, like group by folder then communities.']);
  });

  it("resolves a word with Bands to a field's number", () => {
    expect(resolveGroupingKeyWord("size", VOCABULARY, { count: 6, method: "equal-counts" })).toEqual({
      resolution: "exact",
      key: { kind: "number", number: { of: "field", field: "size" }, bands: { count: 6, method: "equal-counts" } },
    });
    expect(resolveGroupingKeyWord("folder", VOCABULARY, { count: 4 })).toMatchObject({
      resolution: "unknown",
      message: "Only a number splits into Bands, and folder is not one.",
    });
    expect(resolveGroupingKeyWord("louvain", undefined, { count: 4 }).resolution).toBe("unknown");
    expect(resolveGroupingKeyWord("communities", undefined, { count: 4 }).resolution).toBe("unknown");
  });

  it("prints a number with its Bands, the default count and width said plainly", () => {
    expect(printGroupingKey({ kind: "number", number: { of: "field", field: "size" } })).toBe("size in 4 bands");
    expect(printGroupingKey({ kind: "number", number: { of: "field", field: "line count" }, bands: { count: 5, method: "equal-counts" } })).toBe(
      '"line count" in 5 equal-count bands'
    );
  });

  it("round-trips a number's Bands through the parser", () => {
    for (const text of [
      "group by size in 4 bands",
      "group by folder then size in 7 equal-count bands",
      "group [kind = code] by lines in 2 bands then community",
    ]) {
      const parsed = parseGroupingText(text)!;
      const keys = parsed.keyWords.map((word, index) => {
        const resolved = resolveGroupingKeyWord(word, VOCABULARY, parsed.keyBands?.[index]);
        if (resolved.resolution !== "exact") throw new Error(word);
        return resolved.key;
      });
      expect(printGrouping({ keys, ...(parsed.scope ? { scope: parsed.scope } : {}) })).toBe(text);
    }
  });
});

describe("Graph facts in the grammar (#216)", () => {
  /** The Graphify sample's vocabulary with its Graph facts: the number of links, and a made-up yes or no. */
  const WITH_FACTS: GroupingKeyVocabulary = {
    ...VOCABULARY,
    facts: [
      { fact: "number of links", kind: "number", hint: "how many links each node has" },
      { fact: "loose", kind: "yes-or-no", hint: "whether a node has no links" },
    ],
  };
  const words = WITH_FACTS.facts!.map((entry) => entry.fact);
  const numberOfLinks = { kind: "number", number: { of: "fact", fact: "number of links" } } as const;

  it("offers each fact by its own key after the algorithms: a number in 4 Bands, yes or no in two", () => {
    expect(groupingKeyOptions(WITH_FACTS).map(printGroupingKey)).toEqual([
      "folder",
      "community",
      "kind",
      "communities",
      "components",
      "k-core",
      "number of links in 4 bands",
      "loose",
      "contains",
      "method",
      "calls",
      "queries",
    ]);
    expect(groupingKeyOptions(WITH_FACTS).at(7)).toEqual({ kind: "fact", fact: "loose" });
  });

  it("reads a fact's name of several words as one key, with or without Bands", () => {
    expect(parseGroupingText("group by number of links in 4 bands", { words })).toMatchObject({
      keyWords: ["number of links"],
      keyBands: [{ count: 4 }],
      diagnostics: [],
    });
    expect(parseGroupingText("group by Number of Links then folder", { words })).toMatchObject({
      keyWords: ["Number of Links", "folder"],
      diagnostics: [],
    });
    // Still being typed, the start of a fact's name is no error.
    expect(parseGroupingText("group by number of li", { words })!.diagnostics).toEqual([]);
    // Words that name no fact are still two keys missing a then.
    expect(parseGroupingText("group by number of rooms", { words })!.diagnostics.map((d) => d.message)).toEqual([
      'Put "then" between keys, like group by folder then communities.',
    ]);
    expect(parseGroupingText("group by number of links in 4 bands")!.diagnostics).not.toEqual([]);
  });

  it("names a number fact by its name alone, in 4 Bands, and with Bands as written", () => {
    expect(resolveGroupingKeyWord("number of links", WITH_FACTS)).toEqual({ resolution: "exact", key: numberOfLinks });
    expect(resolveGroupingKeyWord("Number of links", WITH_FACTS, { count: 4 })).toEqual({ resolution: "exact", key: numberOfLinks });
    expect(resolveGroupingKeyWord("number of links", WITH_FACTS, { count: 6, method: "equal-counts" })).toEqual({
      resolution: "exact",
      key: { ...numberOfLinks, bands: { count: 6, method: "equal-counts" } },
    });
  });

  it("names a yes or no fact by its own key, and splits it into no Bands", () => {
    expect(resolveGroupingKeyWord("loose", WITH_FACTS)).toEqual({ resolution: "exact", key: { kind: "fact", fact: "loose" } });
    expect(resolveGroupingKeyWord("loose", WITH_FACTS, { count: 4 })).toMatchObject({
      resolution: "unknown",
      message: "Only a number splits into Bands, and loose is yes or no.",
    });
  });

  it("leaves a Dataset's own links field a field: the word links never names the fact", () => {
    const own: GroupingKeyVocabulary = { ...WITH_FACTS, fields: [...WITH_FACTS.fields, { field: "links", distinct: 3, covered: 40 }] };
    expect(resolveGroupingKeyWord("links", own)).toEqual({ resolution: "exact", key: { kind: "field", field: "links" } });
    expect(resolveGroupingKeyWord("links", WITH_FACTS, { count: 4 })).toEqual({
      resolution: "exact",
      key: { kind: "number", number: { of: "field", field: "links" } },
    });
  });

  it("round-trips group by number of links in 4 bands, and a yes or no fact nested under it", () => {
    for (const text of ["group by number of links in 4 bands", "group by number of links in 6 equal-count bands then loose"]) {
      const parsed = parseGroupingText(text, { words })!;
      expect(parsed.diagnostics).toEqual([]);
      const keys = parsed.keyWords.map((word, index) => {
        const resolved = resolveGroupingKeyWord(word, WITH_FACTS, parsed.keyBands?.[index]);
        if (resolved.resolution !== "exact") throw new Error(word);
        return resolved.key;
      });
      expect(printGrouping({ keys })).toBe(text);
    }
  });
});

describe("the query lines key", () => {
  const queries = { kind: "queries" } as const;

  it("reads queries, query lines and query as the key", () => {
    for (const word of ["queries", "query", "query lines", "Query Lines", "query line"]) {
      expect(resolveGroupingKeyWord(word, VOCABULARY), word).toEqual({ resolution: "exact", key: queries });
      expect(resolveGroupingKeyWord(word, undefined), word).toEqual({ resolution: "exact", key: queries });
    }
  });

  it("parses `group by query lines` as one key, alone or nested, with no vocabulary words", () => {
    expect(parseGroupingText("group by query lines")).toMatchObject({ keyWords: ["query lines"], diagnostics: [] });
    expect(parseGroupingText("group by query lines then folder")).toMatchObject({
      keyWords: ["query lines", "folder"],
      diagnostics: [],
    });
    expect(parseGroupingText("group by folder then query lines")).toMatchObject({
      keyWords: ["folder", "query lines"],
      diagnostics: [],
    });
    // Still being typed.
    expect(parseGroupingText("group by query li")!.diagnostics).toEqual([]);
  });

  it("is offered with every vocabulary, after the relations", () => {
    expect(groupingKeyOptions(VOCABULARY).at(-1)).toEqual(queries);
    expect(groupingKeyOptions(undefined).at(-1)).toEqual(queries);
  });

  it("prints as queries and round-trips through the parser", () => {
    expect(printGroupingKey(queries)).toBe("queries");
    for (const text of ["group by queries", "group by queries then community", "group by folder then queries"]) {
      const parsed = parseGroupingText(text)!;
      const keys = parsed.keyWords.map((word) => {
        const resolved = resolveGroupingKeyWord(word, VOCABULARY);
        if (resolved.resolution !== "exact") throw new Error(`${word} did not resolve`);
        return resolved.key;
      });
      expect(printGrouping({ keys }), text).toBe(text);
    }
    expect(printGrouping({ keys: [queries] })).toBe("group by queries");
  });
});

describe("a field named like a grouping word (ticket 048)", () => {
  // The words the grammar reads as a key of its own, before any field of the same name.
  const RESERVED = ["communities", "louvain", "cluster", "components", "kcore", "folder", "paths", "queries", "query lines", "then"];
  const withFields: GroupingKeyVocabulary = {
    ...VOCABULARY,
    fields: [...VOCABULARY.fields, ...RESERVED.map((field) => ({ field, distinct: 3, covered: 10 }))],
  };

  const roundTrip = (text: string, vocabulary: GroupingKeyVocabulary | undefined) => {
    const parsed = parseGroupingText(text)!;
    const resolved = resolveGroupingKeyWord(parsed.keyWords[0]!, vocabulary, parsed.keyBands?.[0], parsed.keyQuoted?.[0]);
    return resolved.resolution === "exact" ? resolved.key : resolved;
  };

  it("reads a quoted key as the field, and the same word unquoted as the algorithm", () => {
    expect(roundTrip('group by "communities"', withFields)).toEqual({ kind: "field", field: "communities" });
    expect(roundTrip('group by "louvain"', withFields)).toEqual({ kind: "field", field: "louvain" });
    expect(roundTrip("group by communities", withFields)).toEqual({ kind: "algorithm", algorithm: "louvain" });
    expect(roundTrip("group by louvain", withFields)).toEqual({ kind: "algorithm", algorithm: "louvain" });
  });

  it("reads a quoted key as the field when the parse has no vocabulary", () => {
    expect(roundTrip('group by "communities"', undefined)).toEqual({ kind: "field", field: "communities" });
    expect(roundTrip("group by communities", undefined)).toEqual({ kind: "algorithm", algorithm: "louvain" });
  });

  it("quotes a field or a relation named like a grouping word when it prints, and reads it back as the same key", () => {
    for (const name of RESERVED) {
      // A relation of the name comes before a field of it in the vocabulary, so each gets its own.
      const asRelation = { ...VOCABULARY, relations: [...VOCABULARY.relations, { relation: name, count: 1, containment: false }] };
      const cases = [
        { key: { kind: "field", field: name }, vocabulary: withFields },
        { key: { kind: "relation", relation: name }, vocabulary: asRelation },
      ] as const;
      for (const { key, vocabulary } of cases) {
        const printed = printGroupingKey(key);
        expect(printed, name).toBe(`"${name}"`);
        expect(roundTrip(`group by ${printed}`, vocabulary), name).toEqual(key);
      }
    }
  });

  it("leaves other field names as they were", () => {
    expect(printGroupingKey({ kind: "field", field: "community" })).toBe("community");
    expect(printGroupingKey({ kind: "field", field: "file type" })).toBe('"file type"');
    expect(printGroupingKey({ kind: "algorithm", algorithm: "louvain" })).toBe("communities");
    expect(printGroupingKey({ kind: "folder" })).toBe("folder");
  });

  it("does not take a quoted word and the same word bare for one key twice", () => {
    expect(errorsOf('group by "communities" then communities')).toEqual([]);
    expect(errorsOf('group by "communities" then "Communities"')).toEqual(['Each key can be used once, and "communities" is there twice.']);
  });
});

describe("ordered steps in the grammar (ticket 127)", () => {
  const orderKey = { kind: "order", field: "created" } as const;
  const roundTrip = (text: string) => {
    const parsed = parseGroupingText(text)!;
    expect(parsed.diagnostics).toEqual([]);
    return parsed.keyWords.map((word, index) =>
      resolveGroupingKeyWord(word, VOCABULARY, parsed.keyBands?.[index], parsed.keyQuoted?.[index], parsed.keySteps?.[index])
    );
  };

  it("prints an order key as its field in steps, with the unit when one is fixed", () => {
    expect(printGroupingKey(orderKey)).toBe("created in steps");
    expect(printGroupingKey({ ...orderKey, unit: "month" })).toBe("created in steps by month");
    expect(printGrouping({ keys: [orderKey, { kind: "algorithm", algorithm: "louvain" }] })).toBe(
      "group by created in steps then communities"
    );
  });

  it("parses what it prints, so print and parse round-trip", () => {
    for (const keys of [
      [orderKey],
      [{ ...orderKey, unit: "week" as const }, { kind: "folder" as const }],
      [{ kind: "field" as const, field: "kind" }, { kind: "order" as const, field: "due date", unit: "year" as const }],
    ]) {
      const text = printGrouping({ keys });
      expect(roundTrip(text).map((resolved) => resolved.resolution)).toEqual(keys.map(() => "exact"));
      expect(roundTrip(text).map((resolved) => (resolved as { key: unknown }).key)).toEqual(keys);
    }
  });

  it("explains a steps phrase that is not whole", () => {
    const message = "Write steps after the field, like created in steps or created in steps by month.";
    expect(errorsOf("group by created in steps by")).toEqual([message]);
    expect(errorsOf("group by created in steps by fortnight")).toEqual([message]);
    expect(errorsOf("group by created in steps by month")).toEqual([]);
  });
});
