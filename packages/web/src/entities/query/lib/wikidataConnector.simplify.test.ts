import { describe, expect, it } from "vitest";

import { resolveEntityLabel } from "./wikidataConnector/identity";
import { simplifyBindings } from "./wikidataConnector/sparql";

/**
 * Regression for the label-loss bug: `wdk.simplify.sparqlResults` collapses `?<base><Suffix>`
 * projections into a nested object and drops the flat `*Label`/`*Description` keys.
 * `simplifyBindings` reads the raw bindings instead, keeping every projected var as its own value.
 */
describe("simplifyBindings (Wikidata SPARQL adapter)", () => {
  it("flattens raw bindings to { var: value }, preserving every *Label / *Description var", () => {
    const raw = {
      results: {
        bindings: [
          {
            item: { type: "uri", value: "http://www.wikidata.org/entity/Q17714" },
            itemLabel: { type: "literal", value: "Stephen Hawking" },
            itemDescription: { type: "literal", value: "British theoretical physicist" },
            neighbor: { type: "uri", value: "http://www.wikidata.org/entity/Q81087" },
            neighborLabel: { type: "literal", value: "University College, Oxford" },
            prop: { type: "uri", value: "http://www.wikidata.org/entity/P69" },
            propLabel: { type: "literal", value: "educated at" },
            direction: { type: "literal", value: "out" },
          },
        ],
      },
    };

    const [row] = simplifyBindings(raw);

    // The label-service vars survive — this is exactly what `wdk.simplify` dropped.
    expect(row?.neighborLabel).toBe("University College, Oxford");
    expect(row?.propLabel).toBe("educated at");
    expect(row?.itemLabel).toBe("Stephen Hawking");
    expect(row?.itemDescription).toBe("British theoretical physicist");
    // Entity URIs stay as raw values (downstream parses the QID/PID from them).
    expect(row?.neighbor).toBe("http://www.wikidata.org/entity/Q81087");
    expect(row?.prop).toBe("http://www.wikidata.org/entity/P69");
    expect(row?.direction).toBe("out");
  });

  it("returns an empty array when there are no bindings", () => {
    expect(simplifyBindings({})).toEqual([]);
    expect(simplifyBindings({ results: { bindings: [] } })).toEqual([]);
  });
});

/**
 * Regression for the QID-as-label bug: entities with no English label (e.g. Q5771800,
 * "Claudia Sheinbaum") were rendered as the bare QID since only `labels.en` was read.
 */
describe("resolveEntityLabel (en → mul → sitelink fallback)", () => {
  it("prefers the English label when present", () => {
    expect(resolveEntityLabel({ en: { value: "Douglas Adams" }, mul: { value: "x" } })).toBe(
      "Douglas Adams"
    );
  });

  it("falls back to the mul label when there is no en label (the Sheinbaum case)", () => {
    expect(resolveEntityLabel({ mul: { value: "Claudia Sheinbaum" } }, "Claudia Sheinbaum")).toBe(
      "Claudia Sheinbaum"
    );
  });

  it("falls back to the enwiki sitelink title when no en/mul label exists", () => {
    expect(resolveEntityLabel({ es: { value: "Algo" } }, "Some Title")).toBe("Some Title");
  });

  it("returns undefined when nothing resolves, so callers keep their id fallback", () => {
    expect(resolveEntityLabel(undefined)).toBeUndefined();
    expect(resolveEntityLabel({})).toBeUndefined();
  });
});
