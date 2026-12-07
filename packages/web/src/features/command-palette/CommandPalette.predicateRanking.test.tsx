// @vitest-environment jsdom
// #76 (audit F17): pin a mathematician from search, and "connect it to something" offered
// publication date and director among the first rows. The pinned entity is not on screen yet,
// so neither the scene nor its label knows its kind; the description the connector resolved
// with it ("English mathematician (1815–1852)") does. Full mount, because the description is
// learned at pin time inside the palette.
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
import {
  WIKIDATA_PROPERTY_PHRASES,
  WIKIDATA_PROPERTY_VOCABULARY,
} from "@/entities/query/lib/wikidataConnector/queryResolver";
import type { ConnectorDefinition, ConnectorId } from "@/entities/query/model/connector";
import { connectorRegistry } from "@/entities/query/model/connector";
import { LOOKUP_LIMIT_DEFAULT } from "@/entities/query/model/remoteQuery";
import type {
  RemoteOperation,
  RemoteQueryResult,
  ResolvedEntity,
} from "@/entities/query/model/remoteQuery";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import { installCommandPaletteDom } from "@/shared/test/commandPaletteDom";

installCommandPaletteDom();

const ADA: ResolvedEntity = {
  id: "Q7259",
  label: "Ada Lovelace",
  description: "English mathematician (1815–1852)",
};

const searchEntities = vi.fn(async ({ query }: { query: string }) => {
  if (!query.trim().toLowerCase().startsWith("ada")) return [];
  return [
    {
      id: "wikidata-search:Q7259",
      label: "Ada Lovelace",
      hint: "Q7259 · English mathematician (1815–1852)",
      group: "Structural" as const,
      confidence: 0.97,
      program: { sourceText: query, statements: [] },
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
                entity: ADA,
                depth: 0,
                direction: "both",
                limit: LOOKUP_LIMIT_DEFAULT,
              },
            },
            "Bring Ada Lovelace into the Scene from Wikidata."
          ),
        },
      ],
      diagnostics: [],
      chips: [{ kind: "query" as const, label: "Ada Lovelace" }],
      disabled: false,
    },
  ];
});

const stubWikidata = (): ConnectorDefinition =>
  ({
    id: "wikidata",
    label: "Wikidata",
    materialization: "client-fetch",
    defaultSceneEntry: "seedPrompt",
    capabilities: new Set(["load", "path", "search"]),
    propertyPhrases: WIKIDATA_PROPERTY_PHRASES,
    propertyVocabulary: WIKIDATA_PROPERTY_VOCABULARY,
    ownsNode: () => true,
    supportsRemoteOperation: (operation: RemoteOperation["kind"]) => operation === "lookup",
    executeRemoteQuery: async () => ({}) as RemoteQueryResult,
    // The pinned ref re-confirms by id; answer it (no description needed for the ranking).
    resolveEntities: async ({ query }: { query: string }) =>
      query.trim() === "Q7259" || query.trim().toLowerCase() === "ada lovelace"
        ? [{ id: "Q7259", label: "Ada Lovelace" }]
        : [],
    searchEntities: (...args: Parameters<typeof searchEntities>) => searchEntities(...args),
  }) as unknown as ConnectorDefinition;

const Harness = () => {
  const [query, setQuery] = useState("Ada");
  return <CommandPaletteContent sourceId="wd-1" query={query} setQuery={setQuery} />;
};

const textarea = () => screen.getByLabelText("Query composer") as HTMLTextAreaElement;

const propertyRowOrder = () =>
  Array.from(document.querySelectorAll('[cmdk-item][data-value^="triple-property-"]')).map(
    (row) => row.getAttribute("data-value")
  );

describe("#76: predicate rows for a pinned person", () => {
  beforeEach(() => {
    useGraphStore.setState({ brain: createGraphologyBrain() });
    useCommandPaletteStore.setState({ phase: { kind: "browse" } });
    useSceneDataSourceStore.getState().clearAll();
    useSceneDataSourceStore.getState().attachSource("wd-1", "Wikidata", "wikidata");
    connectorRegistry.register(stubWikidata());
  });

  afterEach(() => {
    cleanup();
    useOntologySchemaStore.setState({ nodeTags: new Set() });
  });

  it("keeps director and publication date out of the first rows", async () => {
    render(<Harness />);
    const element = textarea();
    element.setSelectionRange(3, 3);
    fireEvent.select(element);
    await waitFor(() =>
      expect(document.querySelector('[cmdk-item][data-value="wikidata-search:Q7259"]')).not.toBeNull()
    );

    // Pin the entity (Tab), then the property rows follow the pill.
    fireEvent.keyDown(element, { key: "Tab" });
    await waitFor(() => expect(textarea().value).toBe("Ada Lovelace (Q7259) "));
    await waitFor(() => expect(propertyRowOrder().length).toBeGreaterThanOrEqual(5));

    const order = propertyRowOrder();
    expect(order.slice(0, 3)).toEqual([
      "triple-property-place-of-birth",
      "triple-property-occupation",
      "triple-property-country",
    ]);
    expect(order.slice(0, 3)).not.toContain("triple-property-director");
    expect(order.slice(0, 3)).not.toContain("triple-property-publication-date");
  });
});
