import { describe, expect, it } from "vitest";

import { printEntityRef, splitEntityRef } from "./entityRef";

describe("printEntityRef", () => {
  it("prints label (id) for a resolved entity", () => {
    expect(printEntityRef({ id: "Q20811", label: "Ada" })).toBe("Ada (Q20811)");
  });
  it("prints the bare label when the id is empty (unresolved)", () => {
    expect(printEntityRef({ id: "", label: "Ada" })).toBe("Ada");
  });
});

describe("splitEntityRef", () => {
  it("splits a trailing paren group", () => {
    expect(splitEntityRef("Ada (Q20811)")).toEqual({ label: "Ada", id: "Q20811" });
  });
  it("takes only the LAST paren group when the label has its own", () => {
    expect(splitEntityRef("Mercury (planet) (Q308)")).toEqual({ label: "Mercury (planet)", id: "Q308" });
  });
  it("splits a label whose own disambiguator LOOKS like a ref — the parser, not the notation, disambiguates", () => {
    expect(splitEntityRef("Mercury (planet)")).toEqual({ label: "Mercury", id: "planet" });
  });
  it("returns null when there is no label part, no paren group, or trailing text", () => {
    expect(splitEntityRef("Ada")).toBeNull();
    expect(splitEntityRef("(Q20811)")).toBeNull();
    expect(splitEntityRef("Ada (Q20811) extra")).toBeNull();
    expect(splitEntityRef("Ada (two words)")).toBeNull(); // ids never contain spaces
  });
  it("round-trips print → split for id-bearing entities", () => {
    const entity = { id: "Q7259", label: "Ada Lovelace" };
    expect(splitEntityRef(printEntityRef(entity))).toEqual({ label: "Ada Lovelace", id: "Q7259" });
  });
});
