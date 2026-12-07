import { describe, expect, it } from "vitest";

import { isLiveConnector } from "./datasetLiveness";

// Registers the static connectors, as `main.tsx` does at boot.
import "@/entities/query/lib/connectors";

describe("isLiveConnector", () => {
  it("marks a client-fetch connector (Wikidata) live", () => {
    expect(isLiveConnector("wikidata")).toBe(true);
  });

  it("does not mark imported data live", () => {
    expect(isLiveConnector("imported")).toBe(false);
  });

  it("is false with no connector", () => {
    expect(isLiveConnector(undefined)).toBe(false);
  });
});
