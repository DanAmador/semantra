// @vitest-environment jsdom
import { GRAPHIFY_READY_MAPPING, type ReadyMapping } from "@semantra/core";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { IDBFactory } from "fake-indexeddb";
import { createStore, set } from "idb-keyval";
import { MemoryRouter, Outlet, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// IndexedDB for this browser's saved mappings, before anything opens it.
vi.stubGlobal("indexedDB", new IDBFactory());

// The Scene's own action, which the click on "Use it in the Scene" loads: watched, never run here.
const opened = vi.hoisted(() => ({ entries: [] as string[] }));
vi.mock("./openEntryInScene", () => ({ openEntryInScene: (id: string) => opened.entries.push(id) }));

import { ConnectorPage } from "./ConnectorPage";
import { ConnectorsPage } from "./ConnectorsPage";

import { useSavedMappingsStore } from "@/entities/query/lib/importedConnector/savedMappings";
import { connectorRegistry } from "@/entities/query/model/connector";
import { registerPrivateConnector, type ConnectorEntry } from "@/entities/query/model/connectorEntries";
import { ROUTES } from "@/shared/config/routes";

/**
 * The Connectors page and a Connector's own page (#201), opened on their own: no Scene, and no code
 * connector registered (registering them loads the Scene's code), so everything here is what a
 * visitor who lands on `/connectors` sees. A test run registers no private Connector, as a public
 * build has none; the one here is made up.
 */

const PRIVATE: ConnectorEntry = {
  id: "made-up-private",
  name: "Workshop",
  kind: "private",
  takes: { kind: "files", files: "a workshop export" },
  working: { by: "reading", connectorId: "imported", readyMapping: { ...GRAPHIFY_READY_MAPPING, id: "workshop", name: "Workshop" } },
  library: {
    takes: "Reads a workshop export",
    about: "One file from the workshop.",
    tools: [{ name: "Bench review", says: "Goes over the bench." }],
  },
};
const MINE: ReadyMapping = { ...GRAPHIFY_READY_MAPPING, id: "saved:mine", name: "Supplier list" };

/** What this browser keeps, as the saved mappings module keeps it. */
const keepInBrowser = (saved: readonly ReadyMapping[]) => set("ready-mappings", saved, createStore("semantra-mappings", "saved"));

/** The pages as the app's layout has them; `sceneOpen` as `AppShell` says it with a Scene parked behind. */
const open = (path: string, { sceneOpen = false }: { sceneOpen?: boolean } = {}) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      {/* The drawer's link to this page, in the Scene parked behind it (#201 review). */}
      {sceneOpen ? (
        <a href="#library" data-connectors-link="">
          All Connectors, each on its own page
        </a>
      ) : null}
      <Routes>
        <Route element={<Outlet context={{ sceneOpen }} />}>
          <Route path={ROUTES.connectors} element={<ConnectorsPage />} />
          <Route path={ROUTES.connectorPage} element={<ConnectorPage />} />
        </Route>
        <Route path={ROUTES.scene} element={<p>The Scene</p>} />
      </Routes>
    </MemoryRouter>,
  );

const title = () => screen.getByRole("heading", { level: 1 });

const taken: (() => void)[] = [];

beforeEach(async () => {
  useSavedMappingsStore.getState().replaceAll([]);
  await keepInBrowser([]);
  opened.entries = [];
});

afterEach(() => {
  cleanup();
  for (const takeBack of taken.splice(0)) takeBack();
  vi.unstubAllEnvs();
});

const group = (id: string) => document.querySelector(`[data-connectors-group="${id}"]`) as HTMLElement | null;
const card = (id: string) => document.querySelector(`[data-connector-card="${id}"]`) as HTMLElement;

describe("the Connectors page (#201)", () => {
  it("opens with no code connector registered: nothing of the Scene is needed", () => {
    expect(connectorRegistry.all()).toEqual([]);
  });

  it("lists every official Connector as a card whose face is its Blueprint, each linking to its own page", async () => {
    open("/connectors");
    expect(screen.getByRole("heading", { level: 1, name: "Connectors" })).toBeTruthy();
    const official = group("official")!;
    expect(within(official).getByRole("heading", { level: 2, name: "Official" })).toBeTruthy();
    expect(within(official).getAllByRole("link").map((link) => [link.textContent, link.getAttribute("href")])).toEqual([
      ["Graphify", "/connectors/graphify"],
      ["Corpus", "/connectors/corpus"],
      ["Lean", "/connectors/lean"],
      ["Wikidata", "/connectors/wikidata"],
      ["Obsidian", "/connectors/obsidian"],
      ["GitHub", "/connectors/github"],
      ["TrustGraph", "/connectors/trustgraph"],
    ]);

    // Its face is its Blueprint, drawn from its summary: a Connector that fetches draws a sample, and says so.
    const graphify = card("graphify");
    expect(graphify.querySelector("[data-blueprint-preview]")).not.toBeNull();
    expect(within(graphify).getByText("Reads a graph.json")).toBeTruthy();
    expect(within(graphify).getByText("Official")).toBeTruthy();
    expect(graphify.querySelector("[data-blueprint-tag]")).toBeNull();
    expect(card("wikidata").querySelector("[data-blueprint-tag]")?.textContent).toBe("Sample");

    // What it can do, as the drawer says it, with no code connector registered.
    const chips = (id: string) => within(within(card(id)).getByRole("list", { name: /^What .* can do$/ })).getAllByRole("listitem");
    expect(chips("graphify").map((chip) => chip.textContent)).toEqual(["Load", "Search", "Expand", "Path", "Match"]);
    expect(chips("wikidata").map((chip) => chip.textContent)).toEqual(["Search", "Expand", "Path", "Match", "Similar"]);
    // Your mappings, with none saved, says how one is made. No Private or Pro group in a build with none.
    await waitFor(() => expect(group("mine")?.textContent).toContain("None yet."));
    expect(group("private")).toBeNull();
    expect(group("pro")).toBeNull();
  });

  it("reads Your mappings from this browser when it is opened on its own", async () => {
    await keepInBrowser([MINE]);
    open("/connectors");
    const link = await within(group("mine")!).findByRole("link", { name: "Supplier list" });
    expect(link.getAttribute("href")).toBe("/connectors/saved%3Amine");
    expect(card("saved:mine").querySelector("[data-blueprint-preview]")).not.toBeNull();
  });

  it("lists a private Connector this build has made available, with what it adds", () => {
    taken.push(registerPrivateConnector(PRIVATE));
    open("/connectors");
    const workshop = card(PRIVATE.id);
    expect(workshop.closest("[data-connectors-group]")?.getAttribute("data-connectors-group")).toBe("private");
    expect(within(workshop).getByText("Private")).toBeTruthy();
    expect(within(workshop).getByText("Bench review")).toBeTruthy();
  });

  it("gives a private Connector that is not available here no card and no address that answers", async () => {
    // Registered by no pack, in a production build: as a public build, which has none of it.
    vi.stubEnv("DEV", false);
    open("/connectors");
    expect(document.body.textContent).not.toContain("Workshop");
    cleanup();

    open(`/connectors/${PRIVATE.id}`);
    expect(await screen.findByRole("heading", { level: 1, name: "No Connector here" })).toBeTruthy();
    expect(document.body.textContent).not.toContain("Workshop");
  });

  it("draws plain coloured shapes with links and no text on cards, while the connector's own page still names its kinds", () => {
    open("/connectors");
    const officialCards = Array.from(group("official")!.querySelectorAll<HTMLElement>("[data-connector-card]"));
    expect(officialCards.length).toBeGreaterThan(0);
    for (const entryCard of officialCards) {
      const preview = entryCard.querySelector<HTMLElement>("[data-blueprint-preview]");
      if (!preview) continue;
      expect(preview.textContent).toBe("");
      const kinds = Array.from(preview.querySelectorAll<HTMLElement>("[data-kind]"));
      expect(kinds.length).toBeGreaterThan(0);
      for (const kind of kinds) expect(kind.style.backgroundColor).not.toBe("");
      expect(preview.querySelectorAll("[data-arrow-chip]")).toHaveLength(0);
    }
    expect(card("graphify").querySelectorAll("path[data-arrow]").length).toBeGreaterThan(0);
    cleanup();

    open("/connectors/graphify");
    const preview = document.querySelector<HTMLElement>('[data-connector-page="graphify"] [data-blueprint-preview]')!;
    expect(Array.from(preview.querySelectorAll("[data-kind]"), (kind) => kind.textContent)).toEqual([
      "code",
      "concept",
      "document",
      "rationale",
    ]);
    expect(preview.querySelectorAll("[data-arrow-chip]").length).toBeGreaterThan(0);
  });
});

// #201 review: the link that led to a page is gone once it opens, so focus would fall to the document.
describe("focus on the Connectors pages (#201)", () => {
  it("goes to the page's title as each opens: the list, a card's page, and back", async () => {
    open("/connectors");
    await waitFor(() => expect(document.activeElement).toBe(title()));
    expect(title().textContent).toBe("Connectors");

    fireEvent.click(within(card("graphify")).getByRole("link", { name: "Graphify" }), { button: 0 });
    await waitFor(() => expect(document.activeElement?.textContent).toMatch(/^Graphify/));
    expect(document.activeElement).toBe(title());

    fireEvent.click(screen.getByRole("link", { name: "All Connectors" }), { button: 0 });
    await waitFor(() => expect(document.activeElement?.textContent).toBe("Connectors"));
  });

  it("goes to the title when the drawer's link in the Scene behind opened it", async () => {
    // Focus is still on the drawer's link as the page opens: it is in the parked Scene, not the page.
    const link = document.createElement("a");
    link.href = "#library";
    document.body.appendChild(link);
    link.focus();
    open("/connectors", { sceneOpen: true });
    await waitFor(() => expect(document.activeElement).toBe(title()));
    link.remove();
  });

  it("puts focus back on the drawer's link after Back to the Scene", async () => {
    open("/connectors/graphify", { sceneOpen: true });
    await waitFor(() => expect(document.activeElement).toBe(title()));
    await act(async () => {
      fireEvent.click(screen.getByRole("link", { name: "Back to the Scene" }), { button: 0 });
    });
    expect(screen.getByText("The Scene")).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(document.querySelector("[data-connectors-link]")));
  });
});

describe("a Connector's own page (#201)", () => {
  it("shows what it takes, its Capabilities, its Blueprint with room, and its sentences", () => {
    open("/connectors/graphify");
    expect(screen.getByRole("heading", { level: 1, name: /^Graphify/ })).toBeTruthy();
    expect(screen.getByText("Official connector · reads files")).toBeTruthy();
    expect(screen.getByText(/^One file: the graph\.json that Graphify writes/)).toBeTruthy();

    const page = document.querySelector('[data-connector-page="graphify"]') as HTMLElement;
    const blueprint = page.querySelector("[data-entry-blueprint]") as HTMLElement;
    expect(blueprint.querySelector("[data-blueprint-tag]")?.textContent).toBe("Preview");
    expect(within(blueprint).getByText("4 kinds, 9 relations. Nothing is loaded, so no counts.")).toBeTruthy();
    // With room: taller than the drawer's pane draws it.
    expect((blueprint.querySelector("[data-blueprint-preview] > div") as HTMLElement).style.height).toBe("420px");
    expect(within(blueprint).getByRole("list", { name: "What the lines mean" })).toBeTruthy();

    const can = page.querySelector("[data-capabilities]") as HTMLElement;
    expect([...can.querySelectorAll("li[data-capability]")].map((row) => row.getAttribute("data-capability"))).toEqual([
      "load",
      "search",
      "expand",
      "path",
      "match",
    ]);
    expect(can.querySelector("[data-not-offered]")?.textContent).toContain("Similar needs a Dataset that stores meaning.");
    // Its sentences, open (#201 review: the ticket and the prototype show them).
    const sentences = page.querySelector("[data-entry-sentences]") as HTMLDetailsElement;
    expect(sentences.open).toBe(true);
    expect(sentences.textContent).toContain("Nodes come from nodes, split into kinds by their file_type.");
    expect(within(page).getByText("Official. Made and kept up by Semantra.")).toBeTruthy();
  });

  it("goes to the Scene with the Connector open in the Datasets drawer, from Use it in the Scene", async () => {
    open("/connectors/wikidata");
    const use = screen.getByRole("link", { name: "Use it in the Scene" });
    expect(use.getAttribute("href")).toBe("/scene");
    await act(async () => {
      fireEvent.click(use, { button: 0 });
    });
    expect(screen.getByText("The Scene")).toBeTruthy();
    await waitFor(() => expect(opened.entries).toEqual(["connector:wikidata"]));
  });

  it("is there for one of Your mappings too, by its own id, read from this browser", async () => {
    await keepInBrowser([MINE]);
    open("/connectors/saved%3Amine");
    expect(await screen.findByRole("heading", { level: 1, name: "Supplier list" })).toBeTruthy();
    expect(screen.getByText("Your mapping · reads files")).toBeTruthy();
    expect(document.querySelector("[data-capabilities]")?.textContent).toContain("Load");
    expect(screen.getByRole("link", { name: "Use it in the Scene" })).toBeTruthy();
  });

  it("answers an address no Connector has with No Connector here, and the way to every Connector", async () => {
    open("/connectors/nowhere");
    expect(await screen.findByRole("heading", { level: 1, name: "No Connector here" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "See every Connector" }).getAttribute("href")).toBe("/connectors");
    expect(screen.getByRole("link", { name: "All Connectors" }).getAttribute("href")).toBe("/connectors");
  });
});
