import { readFileSync } from "node:fs";

import { beforeEach, describe, expect, it } from "vitest";

import { loadableSceneSources, unavailableLoadableSceneSources } from "./loadAllControls";

import { attachSourceCommand } from "@/entities/query/command/attachSourceCommand";
import { runQueryCommand } from "@/entities/query/command/runQueryCommand";
// Boot-time registration, as main.tsx does it.
import "@/entities/query/lib/connectors";
import { importedConnector } from "@/entities/query/lib/importedConnector";
import { useImportedDatasetStore } from "@/entities/query/lib/importedConnector/datasetStore";
import { registerConnectors, type ConnectorDefinition, type ConnectorId } from "@/entities/query/model/connector";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";

const SAMPLE_TEXT = readFileSync(
  new URL("../../../../public/samples/obsidian-library-linker.graph.json", import.meta.url),
  "utf8",
);

beforeEach(() => {
  useNamedQueryStore.getState().clear();
  useSceneDataSourceStore.getState().clearAll();
  useImportedDatasetStore.getState().clear();
});

describe("loadableSceneSources / unavailableLoadableSceneSources (#111 fix round 1)", () => {
  it("excludes an attached-but-unavailable source from loadableSceneSources, and reports it as unavailable", async () => {
    // Available: actually imported, so its dataset is registered.
    const available = importedConnector.fileImport.importFile({
      name: "obsidian-library-linker.graph.json",
      text: SAMPLE_TEXT,
    });
    await runQueryCommand(
      attachSourceCommand({
        sourceId: available.sourceId,
        sourceName: available.sourceName,
        connectorId: importedConnector.id,
      })
    );

    // Unavailable: attached (e.g. restored from a saved scene) but never imported this
    // session, so the imported connector has no dataset for it.
    await runQueryCommand(
      attachSourceCommand({
        sourceId: "imported-gone-abc123",
        sourceName: "gone-graph",
        connectorId: importedConnector.id,
      })
    );

    expect(loadableSceneSources()).toEqual([
      { sourceId: available.sourceId, sourceName: available.sourceName },
    ]);
    expect(unavailableLoadableSceneSources()).toEqual([
      { sourceId: "imported-gone-abc123", sourceName: "gone-graph" },
    ]);
  });

  it("treats a source under a connector with no isSourceAvailable as always loadable", async () => {
    // A made-up live connector that loads and says nothing of availability (cast: the id union is closed).
    const live: ConnectorDefinition = {
      id: "live" as ConnectorId,
      label: "Live",
      materialization: "client-fetch",
      defaultSceneEntry: "none",
      capabilities: new Set(["load"]),
      ownsNode: () => false,
      executeRemoteQuery: () => Promise.reject(new Error("not implemented in test")),
      supportsRemoteOperation: (operation) => operation === "load",
    };
    registerConnectors([live]);
    await runQueryCommand(
      attachSourceCommand({ sourceId: "proj-1", sourceName: "Project One", connectorId: live.id })
    );

    expect(loadableSceneSources()).toEqual([{ sourceId: "proj-1", sourceName: "Project One" }]);
    expect(unavailableLoadableSceneSources()).toEqual([]);
  });
});
