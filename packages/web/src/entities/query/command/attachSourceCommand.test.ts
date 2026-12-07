import { describe, expect, it } from "vitest";

import { attachSourceCommand } from "./attachSourceCommand";

describe("attachSourceCommand", () => {
  it("builds the structural attach command verbatim", () => {
    expect(
      attachSourceCommand({
        sourceId: "s1",
        sourceName: "Wikidata",
        connectorId: "wikidata",
      }),
    ).toEqual({
      family: "structural",
      kind: "attach",
      sourceId: "s1",
      sourceName: "Wikidata",
      connectorId: "wikidata",
    });
  });
});
