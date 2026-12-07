import { beforeAll, describe, expect, it, vi } from "vitest";

import { deriveEntitySearchTerm } from "./entitySearchTerm";

import {
  connectorRegistry,
  type ConnectorDefinition,
  type ConnectorId,
} from "@/entities/query/model/connector";

// The palette must strip a leading action verb/source prefix before feeding the term to the connector's search, or it zero-hits the whole string including the verb.
//
// This whole describe block happens to run with an EMPTY connector registry (nothing in
// this file registers one before it executes), so its `Wikidata:` case incidentally also
// exercises AR5's early-boot fallback path (see `entitySearchTerm.ts`). That coverage is
// implicit and order-dependent, though: the explicit, order-independent pin lives in the
// "empty registry fallback" describe block below, which builds its own pristine module
// graph instead of relying on this block running first.
describe("deriveEntitySearchTerm (DX19)", () => {
  it("strips a retired `seed` verb", () => {
    expect(deriveEntitySearchTerm("seed Ada Lovelace")).toBe("Ada Lovelace");
  });

  it("strips a retired `find` verb", () => {
    expect(deriveEntitySearchTerm("find Ada Lovelace")).toBe("Ada Lovelace");
  });

  it("leaves a verb-less term untouched", () => {
    expect(deriveEntitySearchTerm("Ada Lovelace")).toBe("Ada Lovelace");
  });

  it("returns empty for a bare verb (no search should fire)", () => {
    expect(deriveEntitySearchTerm("seed")).toBe("");
  });

  it("strips a `Wikidata:` source prefix (the seed quick-start stub)", () => {
    expect(deriveEntitySearchTerm("Wikidata: Ada Lovelace")).toBe("Ada Lovelace");
  });

  it("strips a live structural verb (`ask`)", () => {
    expect(deriveEntitySearchTerm("ask Ada Lovelace")).toBe("Ada Lovelace");
  });

  it("does not strip a mid-word verb prefix (word boundary)", () => {
    expect(deriveEntitySearchTerm("Seedling growth")).toBe("Seedling growth");
  });

  it("does not treat a multi-word phrase as a source prefix", () => {
    expect(deriveEntitySearchTerm("Star Wars: A New Hope")).toBe(
      "Star Wars: A New Hope"
    );
  });
});

// AR5 (finding 2, task-4 fix round): the registry is process-wide mutable state with no
// `clear()`/`unregister()` seam, so a test in THIS describe block can't just "empty it out"
// the way it could reset a local fixture. Vitest isolates each test *file's* module graph by
// default, so `vi.resetModules()` + a dynamic re-import gives this test its own pristine
// `connectorRegistry` instance that nothing else in this file has touched yet, regardless of
// describe-block declaration order or execution order. That makes this the honest way to pin
// "empty registry" behavior: not by hoping no earlier block registered a connector, but by
// constructing a module graph where none possibly could have.
describe("deriveEntitySearchTerm — empty registry fallback (explicit, order-independent)", () => {
  it("[EMPTY REGISTRY] falls back to the single-word regex for a single-word source prefix", async () => {
    vi.resetModules();
    const fresh = await import("./entitySearchTerm");
    expect(fresh.deriveEntitySearchTerm("Wikidata: Ada Lovelace")).toBe("Ada Lovelace");
  });

  it("[EMPTY REGISTRY] the fallback regex does NOT peel a multi-word prefix (proves it's the old proxy, not a registry match)", async () => {
    vi.resetModules();
    const fresh = await import("./entitySearchTerm");
    expect(fresh.deriveEntitySearchTerm("Open Library: Moby Dick")).toBe(
      "Open Library: Moby Dick"
    );
  });

  it("[EMPTY REGISTRY] still leaves a mid-phrase colon alone", async () => {
    vi.resetModules();
    const fresh = await import("./entitySearchTerm");
    expect(fresh.deriveEntitySearchTerm("Star Wars: A New Hope")).toBe(
      "Star Wars: A New Hope"
    );
  });
});

const stubConnector = (id: string, label: string): ConnectorDefinition =>
  ({ id: id as ConnectorId, label, capabilities: new Set() }) as unknown as ConnectorDefinition;

// AR5: the seed row inserts `${connector.label}: `, and a connector's label is free text —
// so the strip must peel against the live registry, not a single-word regex proxy. Registered
// once here (not per-test) so these cases run against a real, non-empty registry; the
// "empty registry fallback" block above pins the no-connector-registered path explicitly.
describe("deriveEntitySearchTerm (AR5 — registry-derived source prefix)", () => {
  beforeAll(() => {
    connectorRegistry.register(stubConnector("wikidata", "Wikidata"));
    connectorRegistry.register(stubConnector("open-library", "Open Library"));
  });

  it("peels a multi-word connector label prefix", () => {
    expect(deriveEntitySearchTerm("Open Library: Moby Dick")).toBe("Moby Dick");
  });

  it("still peels a single-word connector label prefix", () => {
    expect(deriveEntitySearchTerm("Wikidata: Ada Lovelace")).toBe("Ada Lovelace");
  });

  it("matches a connector label case-insensitively", () => {
    expect(deriveEntitySearchTerm("open library: Moby Dick")).toBe("Moby Dick");
  });

  it("still does not treat a mid-phrase colon as a source prefix", () => {
    expect(deriveEntitySearchTerm("Star Wars: A New Hope")).toBe(
      "Star Wars: A New Hope"
    );
  });

  it("peels a registered prefix and a trailing verb together", () => {
    expect(deriveEntitySearchTerm("Open Library: find Moby Dick")).toBe("Moby Dick");
  });
});
