import { describe, expect, it } from "vitest";

import { initialsFor } from "./initials";

// #218: signed in, the account slot shows your initials.
describe("initialsFor", () => {
  it("takes the first and last name's first letters", () => {
    expect(initialsFor({ name: "Jana Weber", email: "jana@example.com" })).toBe("JW");
    expect(initialsFor({ name: "  ana maría de la cruz ", email: null })).toBe("AC");
  });

  it("takes one letter from a one-word name", () => {
    expect(initialsFor({ name: "janaw", email: "jana@example.com" })).toBe("J");
  });

  it("falls back to the email's first letter", () => {
    expect(initialsFor({ name: null, email: "dev@local.semantra" })).toBe("D");
    expect(initialsFor({ email: "  zoe@example.com" })).toBe("Z");
  });

  it("skips what is not a letter or a digit, and reads letters outside ASCII", () => {
    expect(initialsFor({ name: "(Jana) Weber", email: null })).toBe("JW");
    expect(initialsFor({ name: "Ölçer Ünal", email: null })).toBe("ÖÜ");
    expect(initialsFor({ name: "李 小龙", email: null })).toBe("李小");
  });

  it("has none when there is nothing to take them from", () => {
    expect(initialsFor({ name: null, email: null })).toBeNull();
    expect(initialsFor({ name: "  ", email: "@" })).toBeNull();
  });
});
