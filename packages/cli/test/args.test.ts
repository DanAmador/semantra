import { describe, expect, it } from "vitest";

import { DEFAULT_LIMIT, HELP, parseArgs, RELATIONS } from "../src/args";

describe("parseArgs", () => {
  it("reads a search with the options in any order, and joins an unquoted query", () => {
    expect(parseArgs(["search", "how", "do", "maps", "resolve", "--vault", "/v", "--limit", "5", "--json", "--wait"])).toEqual({
      kind: "search",
      query: "how do maps resolve",
      options: { vault: "/v", json: true, wait: true, limit: 5 },
    });
    expect(parseArgs(["search", "--vault=/v", "--limit=3", "q"])).toMatchObject({ kind: "search", query: "q", options: { vault: "/v", limit: 3 } });
  });

  it("defaults the limit and leaves JSON to the terminal check", () => {
    expect(parseArgs(["search", "q"])).toEqual({ kind: "search", query: "q", options: { vault: undefined, json: undefined, wait: false, limit: DEFAULT_LIMIT } });
  });

  it("lets --text force readable output and --json force JSON", () => {
    expect(parseArgs(["search", "q", "--text"])).toMatchObject({ options: { json: false } });
    expect(parseArgs(["search", "q", "--json"])).toMatchObject({ options: { json: true } });
  });

  it("takes everything after -- as the query, so a query can start with dashes", () => {
    expect(parseArgs(["search", "--vault", "/v", "--", "--json", "is", "a", "word"])).toMatchObject({ query: "--json is a word" });
  });

  it("reads the index verb, which takes no query", () => {
    expect(parseArgs(["index", "--vault", "/v"])).toEqual({ kind: "index", options: { vault: "/v", json: undefined, wait: false } });
    expect(parseArgs(["index", "oops"])).toMatchObject({ kind: "error" });
  });

  it("reads related with the note's name joined from its words, and the limit", () => {
    expect(parseArgs(["related", "030", "Graph", "verbs", "--vault", "/v", "--limit", "3", "--wait"])).toEqual({
      kind: "related",
      note: "030 Graph verbs",
      options: { vault: "/v", json: undefined, wait: true, limit: 3 },
    });
    expect(parseArgs(["related", "a.md"])).toMatchObject({ options: { limit: DEFAULT_LIMIT } });
  });

  it("reads links with its relations, repeated or separated by commas, and its direction", () => {
    expect(parseArgs(["links", "a.md"])).toEqual({
      kind: "links",
      note: "a.md",
      options: { vault: undefined, json: undefined, wait: false, relations: [], direction: "both" },
    });
    expect(parseArgs(["links", "a.md", "--relation", "blocked_by", "--relation=tagged", "--relation", "tagged,embeds", "--direction", "in"])).toMatchObject({
      options: { relations: ["blocked_by", "tagged", "embeds"], direction: "in" },
    });
  });

  it("reads tag in the three forms of a tag, with --exact", () => {
    for (const given of ["homestudio", "#homestudio", "tag:homestudio"]) {
      expect(parseArgs(["tag", given, "--vault", "/v"])).toEqual({ kind: "tag", tag: given, options: { vault: "/v", json: undefined, wait: false, exact: false } });
    }
    expect(parseArgs(["tag", "a", "--exact", "--json"])).toMatchObject({ options: { exact: true, json: true } });
  });

  it("names the relations when one is unknown, and the options that belong to another verb", () => {
    const unknown = parseArgs(["links", "a.md", "--relation", "linked"]);
    expect(unknown).toMatchObject({ kind: "error", message: expect.stringContaining('Unknown relation "linked"') });
    for (const relation of RELATIONS) expect((unknown as { message: string }).message).toContain(relation);
    expect(parseArgs(["links", "a.md", "--relation", "tagged,nope"])).toMatchObject({ kind: "error" });
    expect(parseArgs(["links", "a.md", "--direction", "sideways"])).toMatchObject({ kind: "error", message: expect.stringContaining("in, out or both") });
    expect(parseArgs(["links", "a.md", "--direction"])).toMatchObject({ kind: "error" });
    expect(parseArgs(["search", "q", "--relation", "tagged"])).toMatchObject({ kind: "error", message: expect.stringContaining("semantra links") });
    expect(parseArgs(["related", "a", "--direction", "in"])).toMatchObject({ kind: "error" });
    expect(parseArgs(["links", "a", "--exact"])).toMatchObject({ kind: "error", message: expect.stringContaining("semantra tag") });
  });

  it("asks for the name each verb needs", () => {
    expect(parseArgs(["related"])).toMatchObject({ kind: "error", message: expect.stringContaining("needs a note") });
    expect(parseArgs(["links", "--json"])).toMatchObject({ kind: "error", message: expect.stringContaining("needs a note") });
    expect(parseArgs(["tag"])).toMatchObject({ kind: "error", message: expect.stringContaining("needs a tag") });
  });

  it("says what is wrong instead of guessing", () => {
    expect(parseArgs(["search"])).toMatchObject({ kind: "error", message: expect.stringContaining("needs a query") });
    expect(parseArgs(["search", "q", "--limit", "0"])).toMatchObject({ kind: "error" });
    expect(parseArgs(["search", "q", "--limit", "many"])).toMatchObject({ kind: "error" });
    expect(parseArgs(["search", "q", "--limit"])).toMatchObject({ kind: "error" });
    expect(parseArgs(["search", "q", "--vault"])).toMatchObject({ kind: "error" });
    expect(parseArgs(["search", "q", "--nope"])).toMatchObject({ kind: "error", message: expect.stringContaining("--nope") });
    expect(parseArgs(["find", "q"])).toMatchObject({ kind: "error", message: expect.stringContaining('"find"') });
  });

  it("answers help and version", () => {
    for (const argv of [[], ["--help"], ["-h"], ["help"], ["search", "--help"], ["links", "--help"]]) expect(parseArgs(argv)).toEqual({ kind: "help" });
    expect(parseArgs(["--version"])).toEqual({ kind: "version" });
  });
});

describe("the help text", () => {
  it("states the JSON that sb and agent harnesses read: path, score, cosine and the passage", () => {
    for (const field of ['"path"', '"score"', '"cosine"', '"passage"', '"index"', '"text"', '"pending"', '"hits"', "--vault", "--limit", "--json", "--wait"]) {
      expect(HELP).toContain(field);
    }
  });

  it("names every verb, once in the usage and once with one example", () => {
    const usage = HELP.slice(HELP.indexOf("Usage"), HELP.indexOf("\nsearch "));
    for (const verb of ["search", "index", "related", "links", "tag"]) {
      expect(usage.match(new RegExp(`^  semantra ${verb}[ "]`, "gm")), verb).toHaveLength(1);
      expect(HELP.match(new RegExp(`^ +Example: semantra ${verb} `, "gm")), verb).toHaveLength(1);
    }
    expect(HELP.match(/Example:/g)).toHaveLength(5);
  });

  it("states the JSON of the graph verbs and the relations links takes", () => {
    for (const field of ['"note"', '"links"', '"direction"', '"relation"', '"nested"', '"tags"', "tag:project/semantra", "--relation", "--direction", "--exact"]) {
      expect(HELP).toContain(field);
    }
    for (const relation of RELATIONS) expect(HELP).toContain(relation);
  });

  it("keeps the documented shape of search, which sb-workflow reads", () => {
    expect(HELP).toContain('"query": "how do maps resolve tickets"');
    expect(HELP).toContain('"passage": { "index": 1, "cosine": 0.61, "text": "..." }');
  });

  it("uses no em dash", () => {
    expect(HELP).not.toContain("—");
    expect(HELP).not.toContain("–");
  });
});
