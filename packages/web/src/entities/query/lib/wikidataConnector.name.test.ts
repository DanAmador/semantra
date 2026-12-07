import { describe, expect, it } from "vitest";

// Boot-time registration, as main.tsx does it.
import "@/entities/query/lib/connectors";
import { connectorRegistry } from "@/entities/query/model/connector";

describe("the Wikidata connector's name (#88, one Wikidata)", () => {
  it('names a new Wikidata source "Wikidata", under the same connector id', () => {
    const wikidata = connectorRegistry.get("wikidata");
    expect(wikidata?.id).toBe("wikidata");
    expect(wikidata?.label).toBe("Wikidata");
    expect(wikidata?.createDefaults?.defaultName).toBe("Wikidata");
    expect(wikidata?.createDefaults?.namePlaceholder).toBe("Wikidata");
  });
});
