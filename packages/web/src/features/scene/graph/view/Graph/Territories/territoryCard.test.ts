import { describe, expect, it } from "vitest";

import {
  buildTerritoryCard,
  territoryCardLines,
  type TerritoryMemberInfo,
  topFolderOf,
} from "./territoryCard";


const member = (
  id: string,
  degree: number,
  extra: Partial<TerritoryMemberInfo> = {},
): TerritoryMemberInfo => ({ id, label: id.toUpperCase(), degree, ...extra });

describe("buildTerritoryCard: the hover card for one territory", () => {
  const fixture: TerritoryMemberInfo[] = [
    member("parser", 9, { kind: "Function" }),
    member("lexer", 4, { kind: "Function" }),
    member("ast", 12, { kind: "Class" }),
    member("token", 4, { kind: "Function" }),
    member("span", 1, { kind: "Class" }),
  ];

  it("carries the name and node count", () => {
    const card = buildTerritoryCard("Parsing", fixture);
    expect(card.name).toBe("Parsing");
    expect(card.count).toBe(5);
  });

  it("lists the top 3 members by degree, ties broken by name", () => {
    expect(buildTerritoryCard("Parsing", fixture).topMembers).toEqual(["AST", "PARSER", "LEXER"]);
  });

  it("reports the dominant kind when no member has a source file", () => {
    expect(buildTerritoryCard("Parsing", fixture).dominant).toEqual({
      basis: "kind",
      label: "Function",
      count: 3,
    });
  });

  it("reports the most common top folder of source_file when present", () => {
    const withFiles = [
      member("a", 1, { kind: "Function", sourceFile: "src/parse/a.ts" }),
      member("b", 1, { kind: "Function", sourceFile: "src/parse/b.ts" }),
      member("c", 1, { kind: "Class", sourceFile: "tests/c.test.ts" }),
      member("d", 1, { kind: "Class", sourceFile: "README.md" }),
      member("e", 1, { kind: "Class" }),
    ];
    expect(buildTerritoryCard("Group 1", withFiles).dominant).toEqual({
      basis: "folder",
      label: "src",
      count: 2,
    });
  });

  it("looks one folder deeper when every member shares the top folder, so the line says something", () => {
    const allInSrc = [
      member("a", 1, { sourceFile: "src/parse/a.ts" }),
      member("b", 1, { sourceFile: "src/parse/b.ts" }),
      member("c", 1, { sourceFile: "src/io/c.ts" }),
      member("d", 1, { sourceFile: "src/main.ts" }),
    ];
    expect(buildTerritoryCard("Group 1", allInSrc).dominant).toEqual({
      basis: "folder",
      label: "src/parse",
      count: 2,
    });
  });

  it("stops at the shared folder when nothing deeper is common", () => {
    const flat = [member("a", 1, { sourceFile: "src/a.ts" }), member("b", 1, { sourceFile: "src/b.ts" })];
    expect(buildTerritoryCard("Group 1", flat).dominant).toEqual({ basis: "folder", label: "src", count: 2 });
  });

  it("has no dominant line when members carry neither a kind nor a folder", () => {
    expect(buildTerritoryCard("Group 2", [member("a", 0), member("b", 0)]).dominant).toBeNull();
  });

  it("uses the id when a member has no label", () => {
    expect(buildTerritoryCard("G", [{ id: "q42", label: "", degree: 3 }]).topMembers).toEqual(["q42"]);
  });
});

describe("topFolderOf", () => {
  it("takes the first folder of the path", () => {
    expect(topFolderOf("packages/web/src/index.ts")).toBe("packages");
    expect(topFolderOf("./lib/util.ts")).toBe("lib");
    expect(topFolderOf("/abs/path/file.ts")).toBe("abs");
    expect(topFolderOf("src\\win\\file.ts")).toBe("src");
  });

  it("has no folder for a bare file name", () => {
    expect(topFolderOf("README.md")).toBeNull();
    expect(topFolderOf("")).toBeNull();
  });
});

describe("territoryCardLines: the card's plain-language copy", () => {
  it("reads naturally, with no em dashes", () => {
    const lines = territoryCardLines({
      name: "Parsing",
      count: 12,
      topMembers: ["AST", "Parser", "Lexer"],
      dominant: { basis: "folder", label: "src", count: 8 },
    });
    expect(lines).toEqual({
      title: "Parsing",
      count: "12 nodes",
      members: "AST, Parser, Lexer",
      dominant: "Mostly in src/ (8 of 12)",
    });
    expect(JSON.stringify(lines)).not.toContain("—");
  });

  it("uses the singular for one node, and says All ... nodes when every member shares the kind", () => {
    expect(
      territoryCardLines({
        name: "Solo",
        count: 1,
        topMembers: ["Ada"],
        dominant: { basis: "kind", label: "Person", count: 1 },
      }),
    ).toEqual({ title: "Solo", count: "1 node", members: "Ada", dominant: "All Person nodes" });
    expect(
      territoryCardLines({
        name: "Mixed",
        count: 5,
        topMembers: [],
        dominant: { basis: "kind", label: "Function", count: 3 },
      }),
    ).toEqual({ title: "Mixed", count: "5 nodes", members: null, dominant: "Mostly Function (3 of 5)" });
  });

  it("has no dominant line when the model has none", () => {
    expect(
      territoryCardLines({ name: "G", count: 2, topMembers: ["A", "B"], dominant: null }).dominant,
    ).toBeNull();
  });

  it("names the Groups inside a family, and how many more there are", () => {
    const base = { name: "services", count: 94, topMembers: ["A"], dominant: null };
    expect(
      territoryCardLines({ ...base, inside: { count: 10, names: ["EPUB Bible Import", "Bible Text Fetcher", "Vault"] } })
        .inside,
    ).toBe("10 groups inside: EPUB Bible Import, Bible Text Fetcher, Vault and 7 more");
    expect(territoryCardLines({ ...base, inside: { count: 2, names: ["Alpha", "Beta"] } }).inside).toBe(
      "2 groups inside: Alpha, Beta",
    );
    expect(territoryCardLines({ ...base, inside: { count: 1, names: ["Alpha"] } }).inside).toBe("1 group inside: Alpha");
    expect(territoryCardLines(base)).not.toHaveProperty("inside");
  });
});

