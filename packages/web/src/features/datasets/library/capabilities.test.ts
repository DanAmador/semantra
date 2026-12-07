import { describe, expect, it } from "vitest";

// Boot-time registration, as main.tsx does it.
import "@/entities/query/lib/connectors";

import { CAPABILITIES, datasetCapabilities, entryOffers, fileCapabilities, offeredCapabilities } from "./capabilities";
import { CAPABILITY_WORDS, GROUP_WORDS, LIBRARY_COPY, LIBRARY_SENTENCES } from "./libraryCopy";

import { connectorRegistry } from "@/entities/query/model/connector";
import { connectorEntries } from "@/entities/query/model/connectorEntries";

/** The Capabilities a person is told of (#195), read from what each code connector declares and carries out. */
describe("offeredCapabilities", () => {
  it("are CONTEXT.md's six, each with a word and a sentence", () => {
    expect(CAPABILITIES).toEqual(["load", "search", "expand", "path", "match", "semantic"]);
    expect(CAPABILITIES.map((capability) => CAPABILITY_WORDS[capability].word)).toEqual([
      "Load",
      "Search",
      "Expand",
      "Path",
      "Match",
      "Similar",
    ]);
    for (const capability of CAPABILITIES) {
      expect(CAPABILITY_WORDS[capability].says.reads).toMatch(/\.$/);
      expect(CAPABILITY_WORDS[capability].says.fetches).toMatch(/\.$/);
    }
  });

  it("says Load as it is carried out: a file's Dataset whole, a fetching Connector's only what is kept", () => {
    // A file's Dataset is all there once read (`importedConnector`'s load returns its whole payload).
    expect(CAPABILITY_WORDS.load.says.reads).toBe("Brings the whole Dataset into the Scene at once.");
    // A Connector that fetches has no whole to bring: its load brings back what earlier fetches kept.
    expect(CAPABILITY_WORDS.load.says.fetches).toBe("Brings what is already kept for the Dataset into the Scene.");
    expect(CAPABILITY_WORDS.load.says.fetches).not.toMatch(/everything|whole|at once/);
  });

  it("reads a file's Dataset as everything but Similar, unless its file stores meaning", () => {
    expect(offeredCapabilities("imported")).toEqual(["load", "search", "expand", "path", "match", "semantic"]);
    expect(fileCapabilities()).toEqual(["load", "search", "expand", "path", "match"]);
    expect(datasetCapabilities("imported", "imported-no-such-dataset")).toEqual(fileCapabilities());
  });

  it("offers Similar for an entry only where its Datasets store meaning", () => {
    const entry = (id: string) => connectorEntries().find((known) => known.id === id)!;
    const offered = offeredCapabilities("imported");
    expect(entryOffers(offered, entry("corpus"))).toContain("semantic");
    expect(entryOffers(offered, entry("graphify"))).not.toContain("semantic");
    expect(entryOffers(offered, entry("github"))).not.toContain("semantic");
    expect(entryOffers(offeredCapabilities("wikidata"), entry("wikidata"))).toContain("semantic");
  });

  it("offers Similar for an entry that fetches and then reads only where its entry says it stores meaning", () => {
    const entry = (id: string) => connectorEntries().find((known) => known.id === id)!;
    const offered = offeredCapabilities("imported");
    // Obsidian fetches and has a Ready mapping, like GitHub; only its flag tells them apart.
    expect(entry("obsidian").working.by).toBe("fetching");
    expect(entry("github").working.by).toBe("fetching");
    expect(entryOffers(offered, entry("obsidian"))).toContain("semantic");
    expect(entryOffers(offered, entry("github"))).not.toContain("semantic");
    expect(entryOffers(offered, entry("corpus"))).toContain("semantic");
  });

  it("counts Expand and Match for a connector that carries out their operation, though the grammar's words lack them", () => {
    const wikidata = connectorRegistry.get("wikidata")!;
    expect(wikidata.capabilities.has("expand")).toBe(false);
    expect(wikidata.supportsRemoteOperation("expand")).toBe(true);
    expect(offeredCapabilities("wikidata")).toEqual(["search", "expand", "path", "match", "semantic"]);
  });

  it("offers only what a connector has: Wikidata has no whole Dataset to load", () => {
    expect(offeredCapabilities("wikidata")).not.toContain("load");
  });

  it("offers nothing for no connector", () => {
    expect(offeredCapabilities(undefined)).toEqual([]);
  });
});

describe("the Connector library's words", () => {
  /** Every sentence a person can read there, whatever its plural form or the way its entry works. */
  const every = [
    ...Object.values(LIBRARY_COPY).flatMap((message) => (typeof message === "string" ? [message] : Object.values(message))),
    ...Object.values(LIBRARY_SENTENCES),
    ...Object.values(GROUP_WORDS).flatMap((words) => [words.title, words.says]),
    ...Object.values(CAPABILITY_WORDS).flatMap((words) => [words.word, words.says.reads, words.says.fetches]),
  ];

  it("say nothing of builds, deployments or development: those are not a person's words", () => {
    for (const text of every) expect(text).not.toMatch(/\bbuilds?\b|deploy|development|\bdev\b/i);
  });

  it("have no em dashes", () => {
    for (const text of every) expect(text).not.toContain("—");
  });
});
