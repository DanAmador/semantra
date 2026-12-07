import { GITHUB_READY_MAPPING, GRAPHIFY_READY_MAPPING, OBSIDIAN_READY_MAPPING, type ReadyMapping } from "@semantra/core";
import { afterEach, describe, expect, it, vi } from "vitest";

// Boot-time registration, as main.tsx does it: an entry works through a registered code connector.
import "@/entities/query/lib/connectors";

import { connectorRegistry } from "./connector";
import {
  availableConnectorEntries,
  availableConnectorFiles,
  availableReadyMappings,
  CODE_CONNECTOR_OFFERINGS,
  connectorAvailability,
  connectorEntries,
  isConnectorAvailable,
  registerPrivateConnector,
  type ConnectorEntry,
} from "./connectorEntries";


/**
 * Connector entries and the one availability check (#191). The official Connectors are written in
 * the entries; a private one is registered by its pack, in a build that includes it (#192). A test
 * run registers none, so it starts as a public build does.
 */

const entry = (id: string): ConnectorEntry => connectorEntries().find((candidate) => candidate.id === id)!;

/** A production build that includes no private Connector, for a visitor without Pro. */
const PUBLIC_BUILD = { development: false, privateConnectors: [] };

/** No Connector is marked Pro yet: a made-up one, to check the rule. */
const PRO_CONNECTOR: ConnectorEntry = { ...entry("graphify"), id: "made-up", name: "Made up", kind: "pro" };

/**
 * A made-up private Connector, as a pack registers one: it reads dropped files with a Ready mapping
 * of its own, whose id is not the entry's. Built from Graphify's reading, so the test needs no
 * private code.
 */
const WORKSHOP_READY_MAPPING: ReadyMapping = { ...GRAPHIFY_READY_MAPPING, id: "workshop-export", name: "Workshop" };
const WORKSHOP_CONNECTOR: ConnectorEntry = {
  id: "workshop",
  name: "Workshop",
  kind: "private",
  takes: { kind: "files", files: "a Workshop export with its metadata" },
  working: { by: "reading", connectorId: "imported", readyMapping: WORKSHOP_READY_MAPPING },
};

/** What each test registered, taken back after it. */
const registered: (() => void)[] = [];
/** As a private Connector's pack does when a build includes it. */
const withWorkshop = () => {
  registered.push(registerPrivateConnector(WORKSHOP_CONNECTOR));
};

afterEach(() => {
  for (const takeBack of registered.splice(0)) takeBack();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("the Connector entries of a build with no private Connector", () => {
  it("are the official ones: Wikidata, Graphify, Corpus, Lean, Obsidian, GitHub and TrustGraph, and none is Pro yet", () => {
    expect(connectorEntries().map(({ id, name, kind }) => [id, name, kind])).toEqual([
      ["wikidata", "Wikidata", "official"],
      ["graphify", "Graphify", "official"],
      ["corpus", "Corpus", "official"],
      ["lean", "Lean", "official"],
      ["obsidian", "Obsidian", "official"],
      ["github", "GitHub", "official"],
      ["trustgraph", "TrustGraph", "official"],
    ]);
  });

  it("say what each takes: a search, dropped files of a known shape, or an account to connect", () => {
    expect(connectorEntries().map(({ id, takes }) => [id, takes])).toEqual([
      ["wikidata", { kind: "search" }],
      ["graphify", { kind: "files", files: "Graphify’s graph.json" }],
      ["corpus", { kind: "files", files: "a corpus file made from CQPweb’s .vrt files" }],
      ["lean", { kind: "files", files: "a Lean proof map (.ndjson) from tools/lean-proofmap" }],
      ["obsidian", { kind: "connect" }],
      ["github", { kind: "connect" }],
      ["trustgraph", { kind: "connect" }],
    ]);
  });

  it("GitHub fetches, and reads what it fetched with its own Ready mapping, which no drop hint names", () => {
    // Drawn whole however big (#263): its Timeline switches the whole load.
    expect(entry("github").working).toEqual({
      by: "fetching",
      connectorId: "imported",
      readyMapping: GITHUB_READY_MAPPING,
      sceneEntry: "whole",
    });
    expect(GITHUB_READY_MAPPING.id).toBe("github");
    expect(availableReadyMappings()).toContain(GITHUB_READY_MAPPING);
    // It takes no files, so the drop hints do not name it.
    expect(availableConnectorFiles()).toEqual(["Graphify’s graph.json", "a corpus file made from CQPweb’s .vrt files", "a Lean proof map (.ndjson) from tools/lean-proofmap"]);
  });

  it("offers Obsidian as an official Connector that fetches, reads with its Ready mapping, and stores meaning", () => {
    const obsidian = entry("obsidian");
    expect(obsidian.kind).toBe("official");
    expect(obsidian.working).toMatchObject({ by: "fetching", connectorId: "imported", storesMeaning: true });
    expect(obsidian.working.readyMapping).toBe(OBSIDIAN_READY_MAPPING);
    expect(obsidian.working.readyMapping?.id).toBe("obsidian");
    // It takes no files, so the drop hints do not name it.
    expect(availableConnectorFiles()).toEqual(["Graphify’s graph.json", "a corpus file made from CQPweb’s .vrt files", "a Lean proof map (.ndjson) from tools/lean-proofmap"]);
  });

  it("lists Obsidian's Ready mapping among the available Ready mappings", () => {
    expect(availableReadyMappings().map((ready) => ready.id)).toContain("obsidian");
  });

  it("TrustGraph fetches through its own code connector, live, with no Ready mapping and no drop hint", () => {
    expect(entry("trustgraph").working).toEqual({ by: "fetching", connectorId: "trustgraph" });
    expect(availableReadyMappings().map(({ id }) => id)).not.toContain("trustgraph");
    expect(availableConnectorFiles()).toEqual(["Graphify’s graph.json", "a corpus file made from CQPweb’s .vrt files", "a Lean proof map (.ndjson) from tools/lean-proofmap"]);
  });

  it("fetch through a code connector of the same name", () => {
    for (const id of ["wikidata", "trustgraph"]) {
      const { name, working } = entry(id);
      expect(working.by).toBe("fetching");
      expect(connectorRegistry.get(working.connectorId)?.label).toBe(name);
    }
  });

  it("name no private Connector, carry none of its Ready mapping, and hint at none of its files", () => {
    // In development too: what is not registered is not there to be available.
    for (const input of [undefined, { development: true }, PUBLIC_BUILD]) {
      expect(availableReadyMappings(input).map(({ id }) => id)).toEqual(["graphify", "corpus", "lean", "obsidian", "github"]);
      expect(availableConnectorFiles(input)).toEqual(["Graphify’s graph.json", "a corpus file made from CQPweb’s .vrt files", "a Lean proof map (.ndjson) from tools/lean-proofmap"]);
    }
    expect(connectorEntries().filter((candidate) => candidate.kind === "private")).toEqual([]);
  });
});

describe("a private Connector, once its pack registers it", () => {
  it("joins the entries after the official ones, by its own name", () => {
    withWorkshop();
    expect(connectorEntries().map(({ id, name, kind }) => [id, name, kind])).toEqual([
      ["wikidata", "Wikidata", "official"],
      ["graphify", "Graphify", "official"],
      ["corpus", "Corpus", "official"],
      ["lean", "Lean", "official"],
      ["obsidian", "Obsidian", "official"],
      ["github", "GitHub", "official"],
      ["trustgraph", "TrustGraph", "official"],
      ["workshop", "Workshop", "private"],
    ]);
    expect(entry("workshop")).toBe(WORKSHOP_CONNECTOR);
    expect(entry("workshop").takes).toEqual({ kind: "files", files: "a Workshop export with its metadata" });
  });

  it("reads files with the Ready mapping it carries, which has the Connector's name", () => {
    withWorkshop();
    const carried = connectorEntries().flatMap(({ name, working }) =>
      working.by === "reading" ? [[name, working.readyMapping.name, working.readyMapping.id]] : [],
    );
    // An entry's id is not its Ready mapping's.
    expect(carried).toEqual([
      ["Graphify", "Graphify", "graphify"],
      ["Corpus", "Corpus", "corpus"],
      ["Lean", "Lean", "lean"],
      ["Workshop", "Workshop", "workshop-export"],
    ]);
  });

  it("has its Ready mapping tried after the official Connectors', and its files named in the drop hints", () => {
    withWorkshop();
    expect(availableReadyMappings().map(({ id }) => id)).toEqual(["graphify", "corpus", "lean", "obsidian", "github", "workshop-export"]);
    expect(availableReadyMappings()[5]).toBe(WORKSHOP_READY_MAPPING);
    expect(availableConnectorFiles()).toEqual([
      "Graphify’s graph.json",
      "a corpus file made from CQPweb’s .vrt files",
      "a Lean proof map (.ndjson) from tools/lean-proofmap",
      "a Workshop export with its metadata",
    ]);
  });

  it("is never shown as the code connector that reads files, which is no Connector of its own", () => {
    withWorkshop();
    const reader = connectorRegistry.get(entry("workshop").working.connectorId)!;
    expect(connectorEntries().some(({ id, name }) => id === reader.id || name === reader.label)).toBe(false);
    expect(reader.label).not.toBe("Imported file");
  });

  it("is registered once however often its pack loads, and is gone when taken back", () => {
    const takeBack = registerPrivateConnector(WORKSHOP_CONNECTOR);
    registered.push(takeBack, registerPrivateConnector(WORKSHOP_CONNECTOR));
    expect(connectorEntries().filter(({ id }) => id === "workshop")).toHaveLength(1);
    takeBack();
    expect(connectorEntries().map(({ id }) => id)).toEqual(["wikidata", "graphify", "corpus", "lean", "obsidian", "github", "trustgraph"]);
  });

  it("only a private Connector is registered: an official or Pro one is written in the entries", () => {
    expect(() => registerPrivateConnector(entry("graphify"))).toThrow(/not private/);
    expect(() => registerPrivateConnector(PRO_CONNECTOR)).toThrow(/not private/);
  });
});

describe("is this Connector available here?", () => {
  it("every Connector is available in development: a private one, a Pro one without Pro", () => {
    withWorkshop();
    const development = { development: true, privateConnectors: [], hasPro: false };
    for (const candidate of [...connectorEntries(), PRO_CONNECTOR]) {
      expect(connectorAvailability(candidate, development)).toBe("available");
    }
    expect(availableConnectorEntries(development)).toEqual([...connectorEntries()]);
  });

  it("an official Connector is available in every build", () => {
    for (const id of ["wikidata", "graphify", "corpus", "lean", "obsidian", "github", "trustgraph"]) {
      expect(connectorAvailability(entry(id), PUBLIC_BUILD)).toBe("available");
    }
  });

  it("a private Connector is available in a production build once it is registered there", () => {
    withWorkshop();
    // Tests run as a development run does; a build is not one.
    vi.stubEnv("DEV", false);
    expect(connectorAvailability(WORKSHOP_CONNECTOR)).toBe("available");
    expect(isConnectorAvailable(WORKSHOP_CONNECTOR)).toBe(true);
    expect(availableConnectorEntries().map(({ id }) => id)).toEqual(["wikidata", "graphify", "corpus", "lean", "obsidian", "github", "trustgraph", "workshop"]);
    expect(availableReadyMappings().map(({ id }) => id)).toEqual(["graphify", "corpus", "lean", "obsidian", "github", "workshop-export"]);
  });

  it("a private Connector is absent where it has not been made available", () => {
    vi.stubEnv("DEV", false);
    // Not registered: the build did not include it.
    expect(connectorAvailability(WORKSHOP_CONNECTOR)).toBe("absent");
    expect(isConnectorAvailable(WORKSHOP_CONNECTOR)).toBe(false);
    // Registered, but asked of a place that has not been given it.
    withWorkshop();
    expect(connectorAvailability(WORKSHOP_CONNECTOR, PUBLIC_BUILD)).toBe("absent");
    expect(connectorAvailability(WORKSHOP_CONNECTOR, { development: false, privateConnectors: ["other"] })).toBe("absent");
    expect(availableConnectorEntries(PUBLIC_BUILD).map(({ id }) => id)).toEqual(["wikidata", "graphify", "corpus", "lean", "obsidian", "github", "trustgraph"]);
    expect(availableReadyMappings(PUBLIC_BUILD).map(({ id }) => id)).toEqual(["graphify", "corpus", "lean", "obsidian", "github"]);
    expect(availableConnectorFiles(PUBLIC_BUILD)).toEqual(["Graphify’s graph.json", "a corpus file made from CQPweb’s .vrt files", "a Lean proof map (.ndjson) from tools/lean-proofmap"]);
    expect(connectorAvailability(WORKSHOP_CONNECTOR, { development: false, privateConnectors: ["workshop"] })).toBe(
      "available",
    );
  });

  it("a Pro connector is shown but locked without Pro, and available with it", () => {
    // `hasPro` defaults to false: there is no Pro yet.
    expect(connectorAvailability(PRO_CONNECTOR, PUBLIC_BUILD)).toBe("locked");
    expect(connectorAvailability(PRO_CONNECTOR, { ...PUBLIC_BUILD, hasPro: false })).toBe("locked");
    expect(isConnectorAvailable(PRO_CONNECTOR, PUBLIC_BUILD)).toBe(false);
    expect(connectorAvailability(PRO_CONNECTOR, { ...PUBLIC_BUILD, hasPro: true })).toBe("available");
    // Pro unlocks Pro connectors only: a private one that has not been made available stays absent.
    expect(connectorAvailability(WORKSHOP_CONNECTOR, { ...PUBLIC_BUILD, hasPro: true })).toBe("absent");
  });
});

// #201: the Connectors page draws every Connector with no Scene, so it cannot register the code
// connectors (that loads the Scene's code). What each one offers is declared beside the entries.
describe("what each code connector offers, declared for a page with no Scene (#201)", () => {
  const OPERATIONS = ["load", "lookup", "path", "match", "expand", "semantic"] as const;

  it("is declared for every registered code connector, and for nothing else", () => {
    expect(Object.keys(CODE_CONNECTOR_OFFERINGS).sort()).toEqual(connectorRegistry.all().map((connector) => connector.id).sort());
  });

  it("is what each registered code connector declares: its grammar capabilities and the operations it carries out", () => {
    for (const connector of connectorRegistry.all()) {
      const declared = CODE_CONNECTOR_OFFERINGS[connector.id];
      expect([...declared.capabilities].sort(), connector.id).toEqual([...connector.capabilities].sort());
      for (const operation of OPERATIONS) {
        expect(declared.operations.has(operation), `${connector.id} ${operation}`).toBe(connector.supportsRemoteOperation(operation));
      }
    }
  });
});
