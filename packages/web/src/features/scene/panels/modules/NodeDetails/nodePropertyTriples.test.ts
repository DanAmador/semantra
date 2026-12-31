import { readVault } from "@semantra/core";
import { describe, expect, it } from "vitest";

import {
  buildNodeDetailFields,
  buildNodePropertyTriples,
  type OntologySchemaSlice,
} from "./nodePropertyTriples";

import { browserHost } from "@/shared/host/browserHost";
import { setHost } from "@/shared/host/currentHost";

const emptySchema: OntologySchemaSlice = {
  classes: {} as OntologySchemaSlice["classes"],
  datatypeProperties: {} as OntologySchemaSlice["datatypeProperties"],
};

// A minimal ontology slice: one class "Human" and one datatype property
// "occupation" (label "Occupation", range xsd:string) scoped to that class.
const schema: OntologySchemaSlice = {
  classes: {
    human: { id: "Human", uri: "http://ex/Human", "rdfs:label": "Human" },
  } as unknown as OntologySchemaSlice["classes"],
  datatypeProperties: {
    occ: {
      id: "occupation",
      uri: "http://ex/occupation",
      "rdfs:label": "Occupation",
      "rdfs:range": "http://www.w3.org/2001/XMLSchema#string",
      "rdfs:domain": "http://ex/Human",
    },
  } as unknown as OntologySchemaSlice["datatypeProperties"],
};

describe("buildNodePropertyTriples", () => {
  it("applies the ontology label as predicate and the range as valueType", () => {
    const triples = buildNodePropertyTriples(
      "src:Q42",
      {
        label: "Douglas Adams",
        properties: { extractedAttributes: { occupation: "writer" } },
      },
      "Human",
      schema,
    );

    expect(triples).toEqual([
      {
        id: "src:Q42|occupation",
        kind: "property",
        subject: { id: "src:Q42", label: "Douglas Adams", type: "Human" },
        predicate: "Occupation",
        object: null,
        value: "writer",
        valueType: "string",
      },
    ]);
  });

  it("falls back to the humanized key and a generic value type with no ontology match", () => {
    const triples = buildNodePropertyTriples(
      "n1",
      { label: "N1", properties: { birth_year: 1952 } },
      undefined,
      emptySchema,
    );

    expect(triples).toHaveLength(1);
    expect(triples[0]).toMatchObject({
      predicate: "Birth Year",
      value: "1952",
      valueType: "value",
    });
  });

  // Regression guard: the fallback predicate must go through the same
  // `humanizePredicate` used by the connector Triples tab (tripleView.ts), not
  // a locally re-implemented humanizer. Before this fix, Node Details had its
  // own first-character-only capitalizer that diverged from tripleView's
  // title-case, so the same predicate rendered "Birth year" here but
  // "Birth Year" in the Triples tab. This pins full title-casing (every word,
  // not just the leading character) so that divergence can't come back.
  it("title-cases every word of the fallback predicate, not just the first character", () => {
    const triples = buildNodePropertyTriples(
      "n3",
      { label: "N3", properties: { favorite_ice_cream_flavor: "vanilla" } },
      undefined,
      emptySchema,
    );

    expect(triples).toHaveLength(1);
    expect(triples[0]).toMatchObject({
      predicate: "Favorite Ice Cream Flavor",
    });
  });

  it("hides internal plumbing keys when there are no extractedAttributes", () => {
    const triples = buildNodePropertyTriples(
      "n2",
      {
        properties: {
          sourceId: "hidden",
          provenanceRunIds: ["r1"],
          role: "Founder",
        },
      },
      undefined,
      emptySchema,
    );

    expect(triples.map((t) => t.predicate)).toEqual(["Role"]);
  });
});

describe("buildNodeDetailFields and buildNodePropertyTriples", () => {
  const modified = Date.UTC(2026, 11, 23, 10, 54);
  const [note] = readVault("vault", [{ path: "Travel/Lisbon.md", text: "A city.", size: 7, modified }]).nodes;
  const rows = () =>
    Object.fromEntries(
      buildNodePropertyTriples(
        "imported-small-vault-1w69oao:Travel/Lisbon.md",
        { label: note.label, properties: { ...note, importedDatasetId: "imported-small-vault-1w69oao" } },
        "note",
        emptySchema,
      ).map((triple) => [triple.predicate, triple.value]),
    );

  it("reads a note's file time as a date in a host pane and keeps internal ids out of properties everywhere", () => {
    const undo = setHost({ ...browserHost, preferredLayout: "thin" });
    try {
      expect(rows().Modified).toMatch(/2026/);
      expect(rows().Modified).not.toContain(String(modified));
      expect(Object.values(rows())).not.toContain("imported-small-vault-1w69oao");
    } finally {
      undo();
    }
    // On desktop web, internal ids still move to Ids rather than Properties.
    expect(String(rows().Modified)).toBe(String(modified));
    expect(Object.values(rows())).not.toContain("imported-small-vault-1w69oao");
  });

  it("splits plain properties from app-kept ids for imported and Wikidata nodes without catching words like valid", () => {
    const fields = buildNodeDetailFields(
      "wikidata:Q42",
      {
        label: "Douglas Adams",
        properties: {
          sourceId: "wikidata",
          provenanceRunIds: ["wd-run-1"],
          importedDatasetId: "imported-small-vault-1w69oao",
          wikidataId: "Q42",
          wikidataUrl: "https://www.wikidata.org/wiki/Q42",
          instanceOfIds: ["Q5"],
          description: "English science fiction author",
          instanceOf: ["human"],
          valid: true,
        },
      },
      "human",
      emptySchema,
    );

    expect(fields.properties.map((r) => [r.name, r.value])).toEqual([
      ["Description", "English science fiction author"],
      ["Instance Of", "human"],
      ["Valid", "true"],
    ]);
    expect(fields.ids.map((r) => [r.name, r.value])).toEqual([
      ["Node Id", "wikidata:Q42"],
      ["Source Id", "wikidata"],
      ["Provenance Run Ids", "wd-run-1"],
      ["Imported Dataset Id", "imported-small-vault-1w69oao"],
      ["Wikidata Id", "Q42"],
      ["Wikidata Url", "https://www.wikidata.org/wiki/Q42"],
      ["Instance Of Ids", "Q5"],
    ]);
  });
});
