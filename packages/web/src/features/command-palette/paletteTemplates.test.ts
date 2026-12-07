import { describe, expect, it } from "vitest";

import { GRAMMAR_TEMPLATES, TEMPLATE_INSERT_TEXT } from "./paletteTemplates";

import { parseCommandText } from "@/entities/query/command/text";
import type { QueryTextContext } from "@/entities/query/command/text/queryTextTypes";

const context = {
  knownKinds: ["human"],
  knownEdgeTypes: [],
  entities: [],
  dataSources: [],
  namedQueries: [],
  selectedNodeIds: [],
  selectedEdgeKeys: [],
} as unknown as QueryTextContext;

// #76: the "select … +1 neighbor" template advertised a `select` verb the grammar has never
// had (its actions are label, highlight, dim and hide), so the printed form a user copies
// could not parse.
describe("the neighbor template round-trips through the parser (#76)", () => {
  const template = GRAMMAR_TEMPLATES.find((t) => t.id === "template-select-neighbors")!;

  it("prints a form the grammar accepts, and inserts the same verb it prints", () => {
    expect(template.label.startsWith("highlight ")).toBe(true);
    expect(template.label).not.toMatch(/\bselect\b/);
    expect(TEMPLATE_INSERT_TEXT["template-select-neighbors"]).toBe("highlight ");
  });

  it("filled in, parses into a runnable highlight with a neighbor step", () => {
    const filled = template.label.replace("<kind or name>", "kind:human");
    const candidates = parseCommandText(filled, context);
    const runnable = candidates.find((c) => c.commands.length > 0 && !c.disabled);
    expect(runnable).toBeDefined();
    expect(runnable!.commands[0]).toMatchObject({
      family: "traversal",
      kind: "applyEffect",
      action: "highlight",
    });
  });
});

// #76: `seed` and `find` read as the same verb to a first-timer; `seed` is gone from the
// lists (its muscle-memory stripping stays in `entitySearchTerm.ts`).
describe("no seed row (#76)", () => {
  it("the verb templates offer find and path, never seed", () => {
    const ids = GRAMMAR_TEMPLATES.map((t) => t.id);
    expect(ids).toContain("template-find");
    expect(ids).toContain("template-path");
    expect(ids.some((id) => id.includes("seed"))).toBe(false);
    expect(Object.keys(TEMPLATE_INSERT_TEXT).some((id) => id.includes("seed"))).toBe(false);
  });
});
