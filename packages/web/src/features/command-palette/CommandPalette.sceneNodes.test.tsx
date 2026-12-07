// @vitest-environment jsdom
// #80: a name typed in the palette lists the Scene's own nodes first, in a section of their own;
// the attached source's search follows under a line that names it. Full-mount on purpose: the
// rows, their sections and Enter's routing only exist when the whole palette is rendered.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const runQueryCommand = vi.fn(async () => {});
vi.mock("@/entities/query/command/runQueryCommand", () => ({
  runQueryCommand: (...args: unknown[]) => runQueryCommand(...(args as [])),
}));

import { CommandPaletteContent } from "./CommandPalette";
import { useCommandPaletteStore } from "./commandPaletteStore";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store/graphStore";
import { useOntologySchemaStore } from "@/entities/ontology/store/ontologySchemaStore";
import { proposalForPlan } from "@/entities/query/lib/remoteHost";
import type { ConnectorDefinition, ConnectorId } from "@/entities/query/model/connector";
import { connectorRegistry } from "@/entities/query/model/connector";
import { LOOKUP_LIMIT_DEFAULT } from "@/entities/query/model/remoteQuery";
import type { RemoteOperation } from "@/entities/query/model/remoteQuery";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import { useInteractionHubStore } from "@/features/interaction/state/interactionHubStore";
import { getSelectedNodeIds } from "@/features/interaction/state/selectedIds";
import { useSelectionStore } from "@/features/interaction/state/selectionStore";
import { installCommandPaletteDom } from "@/shared/test/commandPaletteDom";

installCommandPaletteDom();

const wikidataRow = {
  id: "wikidata-search:Q55638",
  label: "tertiary sector of the economy",
  hint: "Q55638 · economic sector",
  group: "Structural" as const,
  confidence: 0.95,
  program: { sourceText: "services", statements: [] },
  commands: [
    {
      family: "remote" as const,
      proposal: proposalForPlan(
        {
          kind: "remote",
          connectorId: "wikidata" as ConnectorId,
          sourceId: "wd-1",
          sourceName: "Wikidata",
          operation: {
            kind: "lookup",
            entity: { id: "Q55638", label: "tertiary sector of the economy" },
            depth: 0,
            direction: "both",
            limit: LOOKUP_LIMIT_DEFAULT,
          },
        },
        "Bring tertiary sector of the economy into the Scene from Wikidata."
      ),
    },
  ],
  diagnostics: [],
  chips: [],
  disabled: false,
};

const stubWikidata = (): ConnectorDefinition =>
  ({
    id: "wikidata",
    label: "Wikidata",
    materialization: "client-fetch",
    defaultSceneEntry: "seedPrompt",
    capabilities: new Set(["load", "seed", "path", "search"]),
    ownsNode: () => true,
    supportsRemoteOperation: (operation: RemoteOperation["kind"]) => operation === "lookup",
    resolveEntities: async () => [],
    searchEntities: async () => [wikidataRow],
  }) as unknown as ConnectorDefinition;

// A file-backed connector bound to the palette that has no search of its own to offer.
const stubFile = (): ConnectorDefinition =>
  ({
    id: "imported",
    label: "Imported file",
    materialization: "client-fetch",
    capabilities: new Set(["load"]),
    ownsNode: () => true,
    supportsRemoteOperation: () => false,
  }) as unknown as ConnectorDefinition;

const Harness = ({ sourceId, onClose }: { sourceId: string; onClose: () => void }) => {
  const [query, setQuery] = useState("services");
  return <CommandPaletteContent sourceId={sourceId} query={query} setQuery={setQuery} onClose={onClose} />;
};

const textarea = () => screen.getByLabelText("Query composer") as HTMLTextAreaElement;
const sceneRow = () => document.querySelector('[cmdk-item][data-value="scene-node:svc"]');
const headings = () =>
  Array.from(document.querySelectorAll("[cmdk-group-heading]")).map((el) => el.textContent);

const loadGraph = () => {
  const brain = createGraphologyBrain();
  brain.mutate.addNode("svc", { id: "svc", label: "services", type: "folder" });
  brain.mutate.addNode("other", { id: "other", label: "Billing", type: "module" });
  useGraphStore.setState({ brain });
};

describe("#80 the palette finds nodes of the loaded Scene", () => {
  const dispatchIntent = vi.fn();

  beforeEach(() => {
    useCommandPaletteStore.setState({ phase: { kind: "browse" } });
    useSceneDataSourceStore.getState().clearAll();
    // After `clearAll`, which empties the brain as well.
    loadGraph();
    connectorRegistry.register(stubWikidata());
    connectorRegistry.register(stubFile());
    useSelectionStore.getState().clear?.();
    dispatchIntent.mockClear();
    useInteractionHubStore.setState({ dispatchIntent });
    runQueryCommand.mockClear();
  });

  afterEach(() => {
    cleanup();
    useOntologySchemaStore.setState({ nodeTags: new Set() });
  });

  it("a Scene with only a file-backed Dataset: the typed name lists its node, and Enter selects and frames it", async () => {
    useSceneDataSourceStore.getState().attachSource("file-1", "graphify.json", "imported");
    const onClose = vi.fn();
    render(<Harness sourceId="file-1" onClose={onClose} />);
    textarea().setSelectionRange(8, 8);
    fireEvent.select(textarea());

    await waitFor(() => expect(sceneRow()).not.toBeNull());
    expect(headings()).toEqual(["In this Scene"]);
    expect(sceneRow()!.getAttribute("aria-selected")).toBe("true");

    fireEvent.keyDown(textarea(), { key: "Enter" });

    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect([...getSelectedNodeIds()]).toEqual(["svc"]);
    expect(dispatchIntent).toHaveBeenCalledWith({
      type: "cameraFocus",
      mode: "manual",
      target: { type: "node", id: "svc" },
    });
    expect(runQueryCommand).not.toHaveBeenCalled();
  });

  it("with Wikidata attached, the node leads and Wikidata's results say they are Wikidata's", async () => {
    useSceneDataSourceStore.getState().attachSource("wd-1", "Wikidata", "wikidata");
    render(<Harness sourceId="wd-1" onClose={vi.fn()} />);
    textarea().setSelectionRange(8, 8);
    fireEvent.select(textarea());

    await waitFor(() =>
      expect(document.querySelector('[cmdk-item][data-value="wikidata-search:Q55638"]')).not.toBeNull()
    );
    expect(headings()).toEqual(["In this Scene", "From Wikidata"]);
    const values = Array.from(document.querySelectorAll("[cmdk-item]")).map((el) => el.getAttribute("data-value"));
    expect(values.indexOf("scene-node:svc")).toBe(0);
    expect(values.indexOf("wikidata-search:Q55638")).toBeGreaterThan(0);
  });
});
