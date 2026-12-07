import { describe, expect, it } from "vitest";

import { readCondition } from "./condition";

import { all, byKind, derive, filter } from "@/entities/query/model/derivedQuery";

describe("readCondition", () => {
  it("reads a condition the way a Grouping's scope does", () => {
    expect(readCondition("kind = code")).toEqual({ ok: true, source: byKind("code") });
    expect(readCondition("kind=code, label ~ main")).toEqual({
      ok: true,
      source: derive(byKind("code"), [filter("label", "~", "main")]),
    });
    expect(readCondition("label ~ main")).toEqual({
      ok: true,
      source: derive(all(), [filter("label", "~", "main")]),
    });
  });

  it("takes the brackets off when they are typed", () => {
    expect(readCondition("  [kind = code]  ")).toEqual(readCondition("kind = code"));
  });

  it("says what is wrong in plain words, using the parser's own message for a bad clause", () => {
    expect(readCondition("")).toEqual({ ok: false, message: "Write a condition, like kind = code." });
    expect(readCondition("   ")).toEqual({ ok: false, message: "Write a condition, like kind = code." });
    expect(readCondition("[]")).toEqual({ ok: false, message: "Write a condition, like kind = code." });
    expect(readCondition("code")).toEqual({ ok: false, message: 'Invalid predicate "code".' });
    expect(readCondition("= code")).toEqual({ ok: false, message: 'Predicate missing attribute in "= code".' });
  });
});
