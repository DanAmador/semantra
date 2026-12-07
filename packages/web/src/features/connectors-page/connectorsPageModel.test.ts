import { GRAPHIFY_READY_MAPPING, type ReadyMapping } from "@semantra/core";
import { describe, expect, it } from "vitest";

// No code connector is registered in this file, on purpose: the Connectors page draws every
// Connector with no Scene, and registering them loads the Scene's code (#201).
import { connectorPageHref, connectorPageId, entryOfPage, pageCapabilities } from "./connectorsPageModel";

import { connectorRegistry } from "@/entities/query/model/connector";
import {
  connectorEntries,
  type ConnectorAvailabilityInput,
  type ConnectorEntry,
} from "@/entities/query/model/connectorEntries";
import { libraryGroups, type LibraryEntry } from "@/features/datasets/library/libraryEntries";

/** The Connectors page's facts (#201): each Connector's address, and what it can do, with no Scene. */

const PRIVATE: ConnectorEntry = {
  id: "made-up-private",
  name: "Workshop",
  kind: "private",
  takes: { kind: "files", files: "a workshop export" },
  working: { by: "reading", connectorId: "imported", readyMapping: { ...GRAPHIFY_READY_MAPPING, id: "workshop", name: "Workshop" } },
  library: { takes: "Reads a workshop export", about: "One file from the workshop." },
};
const MINE: ReadyMapping = { ...GRAPHIFY_READY_MAPPING, id: "saved:abc", name: "Supplier list" };

const PUBLIC_BUILD: ConnectorAvailabilityInput = { development: false, hasPro: false, privateConnectors: [] };
const BUILD_WITH_PRIVATE: ConnectorAvailabilityInput = { development: false, hasPro: false, privateConnectors: [PRIVATE.id] };

const groupsOf = (availability = PUBLIC_BUILD) =>
  libraryGroups({ connectors: [...connectorEntries(), PRIVATE], saved: [MINE], availability });
const entryNamed = (name: string, availability = PUBLIC_BUILD): LibraryEntry =>
  groupsOf(availability)
    .flatMap((group) => group.entries)
    .find((entry) => entry.name === name)!;

describe("a Connector's own address", () => {
  it("is its entry's id for a Connector, and its own id for one of Your mappings", () => {
    expect(connectorPageId(entryNamed("Graphify"))).toBe("graphify");
    expect(connectorPageHref(entryNamed("Wikidata"))).toBe("/connectors/wikidata");
    expect(connectorPageId(entryNamed("Supplier list"))).toBe("saved:abc");
    expect(connectorPageHref(entryNamed("Supplier list"))).toBe("/connectors/saved%3Aabc");
  });

  it("answers with the entry it names, a Connector before one of Your mappings", () => {
    const groups = groupsOf();
    expect(entryOfPage(groups, "graphify")?.name).toBe("Graphify");
    expect(entryOfPage(groups, "saved:abc")?.name).toBe("Supplier list");
    // A Ready mapping's own id is not a Connector's address: Graphify's carries "graphify" too.
    expect(entryOfPage(groups, GRAPHIFY_READY_MAPPING.id)?.type).toBe("connector");
    expect(entryOfPage(groups, "nowhere")).toBeUndefined();
  });

  it("does not answer for a private Connector that is not available here", () => {
    expect(entryOfPage(groupsOf(PUBLIC_BUILD), PRIVATE.id)).toBeUndefined();
    expect(entryOfPage(groupsOf(BUILD_WITH_PRIVATE), PRIVATE.id)?.name).toBe("Workshop");
  });
});

describe("what a Connector can do, with no code connector registered", () => {
  it("is read from what each code connector declares, as the drawer reads a registered one", () => {
    expect(connectorRegistry.all()).toEqual([]);
    expect(pageCapabilities(entryNamed("Wikidata"))).toEqual(["search", "expand", "path", "match", "semantic"]);
    expect(pageCapabilities(entryNamed("Graphify"))).toEqual(["load", "search", "expand", "path", "match"]);
  });

  it("is what the code connector that reads files offers, for one of Your mappings and a private Connector that reads files", () => {
    expect(pageCapabilities(entryNamed("Supplier list"))).toEqual(["load", "search", "expand", "path", "match"]);
    expect(pageCapabilities(entryNamed("Workshop", BUILD_WITH_PRIVATE))).toEqual(["load", "search", "expand", "path", "match"]);
  });
});
