import { describe, expect, it } from "vitest";

import { escapeRegExp } from "./regex";

describe("escapeRegExp", () => {
  it("escapes every RegExp metacharacter", () => {
    expect(escapeRegExp(".*+?^${}()|[]\\")).toBe(
      "\\.\\*\\+\\?\\^\\$\\{\\}\\(\\)\\|\\[\\]\\\\",
    );
  });

  it("leaves ordinary characters untouched", () => {
    expect(escapeRegExp("Ada Lovelace")).toBe("Ada Lovelace");
  });

  it("produces a pattern that matches the literal input", () => {
    const raw = "a.b(c)";
    expect(new RegExp(escapeRegExp(raw)).test(raw)).toBe(true);
    expect(new RegExp(escapeRegExp(raw)).test("axbXcY")).toBe(false);
  });
});
