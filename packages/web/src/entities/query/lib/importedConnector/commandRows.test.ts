import { readFileSync } from "node:fs";

import { beforeEach, describe, expect, it } from "vitest";

import { importedConnector } from "../importedConnector";

import { useImportedDatasetStore } from "./datasetStore";

import type { QueryCommand } from "@/entities/query/command/queryCommand";
import type { CommandCandidate, QueryTextContext } from "@/entities/query/command/text/queryTextTypes";
import type { RemoteQueryPlan } from "@/entities/query/model/remoteQuery";

const SAMPLE_TEXT = readFileSync(
  new URL("../../../../../public/samples/obsidian-library-linker.graph.json", import.meta.url),
  "utf8",
);

let sourceId = "";

const context = (attached = true): QueryTextContext => ({
  knownKinds: [],
  entities: [],
  selectedNodeIds: [],
  selectedEdgeKeys: [],
  // Wikidata stays the active source, as in the static demo.
  activeSourceId: "demo-wikidata",
  dataSources: [
    { sourceId: "demo-wikidata", sourceName: "Wikidata Explorer", connectorId: "wikidata", attached: true },
    { sourceId, sourceName: "obsidian-library-linker", connectorId: importedConnector.id, attached },
  ],
});

const planOf = (row: CommandCandidate | undefined): RemoteQueryPlan | undefined => {
  const command = row?.commands[0] as QueryCommand | undefined;
  return command?.family === "remote" ? command.proposal.plan : undefined;
};

const suggest = (text: string, attached = true) => importedConnector.suggestCommands(text, context(attached));

beforeEach(() => {
  useImportedDatasetStore.getState().clear();
  sourceId = importedConnector.fileImport.importFile({
    name: "obsidian-library-linker.graph.json",
    text: SAMPLE_TEXT,
  }).sourceId;
});

describe("importedConnector.suggestCommands", () => {
  it("offers a community match bound to the imported source, not the active one", async () => {
    const [row] = suggest("find nodes where community: EPUB Bible Import");
    expect(row?.label).toBe("Community EPUB Bible Import (28 nodes)");
    const plan = planOf(row);
    expect(plan).toMatchObject({ sourceId, connectorId: importedConnector.id, operation: { kind: "match" } });
    const result = await importedConnector.executeRemoteQuery(plan!);
    expect(result.payload.nodes).toHaveLength(28);
  });

  it("offers the same community row for a bare community name or `community <name>`", () => {
    expect(suggest("EPUB Bible Import")[0]?.label).toBe("Community EPUB Bible Import (28 nodes)");
    expect(suggest("community epub bible import")[0]?.label).toBe("Community EPUB Bible Import (28 nodes)");
  });

  it("finds a node by exact name, with an optional depth", () => {
    const [row] = suggest("find BibleEpubImportService");
    expect(row?.label).toBe("Find BibleEpubImportService in obsidian-library-linker");
    expect(planOf(row)?.operation).toMatchObject({ kind: "lookup", depth: 0 });
    const [deep] = suggest("find BibleEpubImportService depth 1");
    expect(deep?.label).toBe("Find BibleEpubImportService and its neighbors in obsidian-library-linker");
    expect(planOf(deep)?.operation).toMatchObject({ kind: "lookup", depth: 1 });
  });

  it("answers a bare name, exact first, then by prefix (3+ characters)", () => {
    const exact = suggest("BibleEpubImportService").map((row) => row.label);
    expect(exact[0]).toBe("Find BibleEpubImportService in obsidian-library-linker");
    const prefix = suggest("bibleepub").map((row) => row.label);
    expect(prefix).toEqual([
      "Find BibleEpubImportService in obsidian-library-linker",
      "Find BibleEpubImportService.ts in obsidian-library-linker",
    ]);
    expect(suggest("bi")).toEqual([]);
  });

  it("paths between two nodes of the same file", async () => {
    const [row] = suggest("path BibleEpubImportService to BibleTextFetcher");
    expect(row?.label).toBe("Path BibleEpubImportService → BibleTextFetcher in obsidian-library-linker");
    const result = await importedConnector.executeRemoteQuery(planOf(row)!);
    expect(result.payload.nodes.length).toBeGreaterThan(1);
  });

  it("stays quiet when nothing resolves or the source is not attached", () => {
    expect(suggest("find Albert Einstein")).toEqual([]);
    expect(suggest("path BibleEpubImportService to Albert Einstein")).toEqual([]);
    expect(suggest("find nodes where community: No Such Thing")).toEqual([]);
    expect(suggest("EPUB Bible Import", false)).toEqual([]);
  });
});
