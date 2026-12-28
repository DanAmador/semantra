// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("sonner", () => ({
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), warning: vi.fn(), loading: vi.fn() }),
}));

import { BlueprintLens, CONTROLS_HEIGHT } from "./BlueprintLens";
import { lensKindKey } from "./lensModel";
import { useLensStore } from "./lensStore";

import { useGraphStore } from "@/entities/brain/store";
import { useOntologyPreviewStore } from "@/entities/ontology/store/ontologyPreviewStore";
// Boot-time registration, as main.tsx does it.
import "@/entities/query/lib/connectors";
import { getImportedDataset, useImportedDatasetStore } from "@/entities/query/lib/importedConnector/datasetStore";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import { useCommandPaletteStore } from "@/features/command-palette/commandPaletteStore";
import { importGraphFile, type ImportedGraph } from "@/features/datasets/model/importGraph";
import { useKeyboardAdapter } from "@/features/interaction/adapters/useKeyboardAdapter";
import { useInteractionHubStore } from "@/features/interaction/state/interactionHubStore";
import { PHONE_QUERY } from "@/shared/hooks/useIsPhone";
import { useSceneObstructionsStore } from "@/features/shell/obstructions/sceneObstructions";
import { queryClient } from "@/shared/api/queryClient";

/** An engine-shaped file: a Part group containing Parts that touch each other. */
const engineJson = (extraLinks: { source: string; target: string; relation: string }[] = []) =>
  JSON.stringify({
    nodes: [
      { id: "g1", label: "Crank group", type: "Part group" },
      { id: "p1", label: "Oil Pan", type: "Part" },
      { id: "p2", label: "Crank Case", type: "Part" },
      { id: "p3", label: "Screw", type: "Part" },
    ],
    links: [
      { source: "g1", target: "p1", relation: "contains" },
      { source: "g1", target: "p2", relation: "contains" },
      { source: "p1", target: "p2", relation: "interference" },
      { source: "p2", target: "p3", relation: "interference" },
      { source: "p1", target: "p3", relation: "clearance" },
      ...extraLinks,
    ],
  });

const importEngine = (text = engineJson()): Promise<ImportedGraph> => importGraphFile({ name: "engine.json", text });

/** A live Dataset with two nodes in the Scene, as a Wikidata lookup leaves them. */
const addWikidata = async () => {
  act(() => useSceneDataSourceStore.getState().attachSource("wd-1", "Wikidata", "wikidata"));
  await act(() =>
    useGraphStore.getState().ingest(
      {
        nodes: [
          { id: "wd:Q11427", label: "steel", type: "material" },
          { id: "wd:Q677", label: "iron", type: "material" },
        ],
        links: [{ id: "wd:Q11427-P186-Q677", source: "wd:Q11427", target: "wd:Q677", type: "made from material" }],
      },
      { sourceId: "wd-1:lookup" },
    ),
  );
};

/** The Scene's own keyboard shortcuts, as `CanvasInteractionEvents` mounts them (document, capture phase). */
const SceneKeys = () => {
  useKeyboardAdapter();
  return null;
};

const setPhone = (phone: boolean) => {
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: phone && query === PHONE_QUERY,
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    onchange: null,
    dispatchEvent: vi.fn(),
  })) as unknown as typeof window.matchMedia;
};

const openLens = () => act(() => useLensStore.getState().setOpen(true));

const mapOf = (container: HTMLElement) => container.querySelector<HTMLElement>("[data-blueprint-map]")!;

/** Where a kind's circle is drawn on the map: its centre and radius. */
const circleOf = (kind: HTMLElement) => {
  const r = parseFloat(kind.style.width) / 2;
  return { x: parseFloat(kind.style.left) + r, y: parseFloat(kind.style.top) + r, r };
};

beforeEach(() => {
  setPhone(false);
  useNamedQueryStore.getState().clear();
  useCommandPaletteStore.getState().close();
  useSceneDataSourceStore.getState().clearAll();
  useGraphStore.getState().resetScene();
  useImportedDatasetStore.getState().clear();
  queryClient.clear();
  useLensStore.setState({ open: false, focus: null, pins: {} });
  useSceneObstructionsStore.setState({ obstructions: null });
  useOntologyPreviewStore.getState().clearAll();
});

afterEach(cleanup);

describe("BlueprintLens (#159)", () => {
  it("renders nothing while the Blueprint is hidden", async () => {
    await importEngine();
    render(<BlueprintLens />);
    expect(screen.queryByRole("region", { name: "Blueprint" })).toBeNull();
  });

  it("folds the Scene into one territory per Dataset, its kinds and its relations", async () => {
    const engine = await importEngine();
    await addWikidata();
    const { container } = render(<BlueprintLens />);
    openLens();

    const lens = screen.getByRole("region", { name: "Blueprint" });
    // One territory per Dataset, in arrival order, named on the map.
    expect([...container.querySelectorAll("[data-territory]")].map((territory) => territory.getAttribute("data-territory"))).toEqual([
      engine.sourceId,
      "wd-1",
    ]);
    expect(within(lens).getByText(engine.sourceName, { selector: "text" })).toBeTruthy();
    expect(within(lens).getByText("Wikidata", { selector: "text" })).toBeTruthy();

    // Kinds, grouped by their Dataset, each a button with its count.
    const engineGroup = within(lens).getByRole("group", { name: engine.sourceName });
    expect(within(engineGroup).getByRole("button", { name: "Part, 3 nodes" })).toBeTruthy();
    expect(within(engineGroup).getByRole("button", { name: "Part group, 1 node" })).toBeTruthy();
    const wikidataGroup = within(lens).getByRole("group", { name: "Wikidata" });
    expect(within(wikidataGroup).getByRole("button", { name: "material, 2 nodes" })).toBeTruthy();

    // Relations as labelled arrows, styled by meaning.
    expect(within(lens).getByRole("button", { name: "interference, 2 links, Part to Part" }).textContent).toBe("interference 2");
    // An undirected file can't tell which end contains the other: "links", so its two kinds in name order.
    expect(within(lens).getByRole("button", { name: "contains, 2 links, Part to Part group" })).toBeTruthy();
    expect(within(lens).getByRole("button", { name: "clearance, 1 link, Part to Part" })).toBeTruthy();
    expect(within(lens).getByRole("button", { name: "made from material, 1 link, material to material" })).toBeTruthy();
    const lines = [...container.querySelectorAll<SVGElement>("[data-arrow]")];
    expect(lines).toHaveLength(4);
    // Wikidata has no Blueprint: its relation is "links", drawn dotted.
    const wikidataLine = lines.find((line) => line.getAttribute("data-relation") === "made from material");
    expect(wikidataLine?.getAttribute("data-meaning")).toBe("unknown");
    expect(wikidataLine?.getAttribute("stroke-dasharray")).toBeTruthy();
  });

  it("opens the dock on a relation: its Dataset, its sentence title, its counts and Query it", async () => {
    const engine = await importEngine();
    await addWikidata();
    const { container } = render(<BlueprintLens />);
    openLens();

    const chip = screen.getByRole("button", { name: "interference, 2 links, Part to Part" });
    fireEvent.contextMenu(chip);

    const dock = screen.getByRole("dialog", { name: "Part · interference · Part" });
    expect(within(dock).getByText(`Relation in ${engine.sourceName}`)).toBeTruthy();
    expect(within(dock).getByText("2 links")).toBeTruthy();
    // Imported: the Mapping panel, on this relation's sentence; no Live note.
    expect(dock.querySelector('[data-slot="lens-mapping"]')?.textContent).toContain("interference:");
    expect(within(dock).queryByText("Live data can't be corrected yet.")).toBeNull();
    expect(within(dock).getByRole("button", { name: "Query it" })).toBeTruthy();
    expect(within(dock).getByText("highlight kind:Part -interference- kind:Part").tagName).toBe("CODE");

    // The focused arrow is drawn in the signal colour, its chip pressed.
    expect(chip.getAttribute("aria-pressed")).toBe("true");
    const line = container.querySelector('[data-arrow][data-relation="interference"]');
    expect(line?.getAttribute("data-focused")).toBe("true");
    // Focus moves into the dock.
    expect(dock.contains(document.activeElement)).toBe(true);
  });

  it("corrects from the dock: is like re-reads the files in place, and the arrow restyles", async () => {
    const engine = await importEngine();
    const { container } = render(<BlueprintLens />);
    openLens();
    fireEvent.contextMenu(screen.getByRole("button", { name: "interference, 2 links, Part to Part" }));
    const dock = screen.getByRole("dialog", { name: "Part · interference · Part" });
    fireEvent.click(dock.querySelector<HTMLElement>('[data-chip="meaning|interference"]')!);
    fireEvent.click(await screen.findByRole("menuitemradio", { name: /is like/ }));
    await waitFor(() =>
      expect(getImportedDataset(engine.sourceId)?.fileMapping.readings.relations).toContainEqual({
        relation: "interference",
        meaning: "similarity",
      }),
    );
    await waitFor(() =>
      expect(container.querySelector('[data-arrow][data-relation="interference"]')?.getAttribute("data-meaning")).toBe(
        "similarity",
      ),
    );
  });

  it("shows a kind's sentences in the dock, under the name the files give it", async () => {
    await importEngine();
    render(<BlueprintLens />);
    openLens();
    fireEvent.contextMenu(screen.getByRole("button", { name: "Part, 3 nodes" }));
    const mapping = document.querySelector('[data-slot="lens-mapping"]');
    expect(mapping?.textContent).toContain("3 Part come from");
    expect(mapping?.querySelector('[data-chip="rename|Part"]')).not.toBeNull();
  });

  it("opens the dock on a live kind with a note that live data can't be corrected yet", async () => {
    await importEngine();
    await addWikidata();
    render(<BlueprintLens />);
    openLens();

    fireEvent.contextMenu(screen.getByRole("button", { name: "material, 2 nodes" }));
    const dock = screen.getByRole("dialog", { name: "material" });
    expect(within(dock).getByText("Kind in Wikidata")).toBeTruthy();
    expect(within(dock).getByText("2 nodes")).toBeTruthy();
    expect(within(dock).getByText("Live data can't be corrected yet.")).toBeTruthy();
    expect(dock.querySelector('[data-slot="lens-mapping"]')).toBeNull();
    expect(within(dock).getByText("highlight kind:material")).toBeTruthy();
  });

  it("closes the dock on Escape with the Scene's shortcuts mounted, and gives focus back to the arrow", async () => {
    await importEngine();
    const dispatch = vi.spyOn(useInteractionHubStore.getState(), "dispatch");
    render(
      <>
        <SceneKeys />
        <BlueprintLens />
      </>,
    );
    openLens();

    const chip = screen.getByRole("button", { name: "interference, 2 links, Part to Part" });
    fireEvent.contextMenu(chip);
    const dock = screen.getByRole("dialog");
    const close = within(dock).getByRole("button", { name: "Close" });
    close.focus();

    fireEvent.keyDown(close, { key: "Escape" });

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(useLensStore.getState().focus).toBeNull();
    expect(document.activeElement).toBe(chip);
    // The Scene's Escape (clear the selection) left the key to the dock.
    expect(dispatch).not.toHaveBeenCalled();
    dispatch.mockRestore();
  });

  it("closes the dock from its ✕", async () => {
    await importEngine();
    render(<BlueprintLens />);
    openLens();
    fireEvent.contextMenu(screen.getByRole("button", { name: "Part, 3 nodes" }));
    fireEvent.click(within(screen.getByRole("dialog", { name: "Part" })).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("Query it prefills the line in the console and closes the dock, the Blueprint still over the Scene", async () => {
    await importEngine();
    render(<BlueprintLens />);
    openLens();

    const kind = screen.getByRole("button", { name: "Part, 3 nodes" });
    fireEvent.contextMenu(kind);
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Query it" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(useCommandPaletteStore.getState().isOpen).toBe(true);
    expect(useCommandPaletteStore.getState().query).toBe("highlight kind:Part");
    expect(useLensStore.getState()).toMatchObject({ open: true, focus: null });
    expect(screen.getByRole("region", { name: "Blueprint" })).toBeTruthy();
    // Keyboard focus goes back to the kind it was opened on.
    expect(document.activeElement).toBe(kind);
  });

  it("folds three relations from a kind to itself into one loop, which lists them in the dock", async () => {
    await importEngine(engineJson([{ source: "p1", target: "p3", relation: "physical_contact" }]));
    const { container } = render(<BlueprintLens />);
    openLens();

    expect(screen.queryByRole("button", { name: /^interference/ })).toBeNull();
    const fold = screen.getByRole("button", { name: "3 relations within Part, 4 links" });
    expect(fold.textContent).toBe("3 within Part");
    expect(container.querySelectorAll("[data-arrow]")).toHaveLength(2);

    fireEvent.contextMenu(fold);
    const dock = screen.getByRole("dialog", { name: "3 within Part" });
    expect(within(dock).getByText("highlight kind:Part -- kind:Part")).toBeTruthy();
    fireEvent.click(within(dock).getByRole("button", { name: "interference, 2 links" }));

    expect(screen.getByRole("dialog", { name: "Part · interference · Part" })).toBeTruthy();
  });

  it("restyles an arrow when a re-read changes its meaning", async () => {
    const engine = await importEngine();
    const { container } = render(<BlueprintLens />);
    openLens();
    const meaningOf = () =>
      container.querySelector('[data-arrow][data-relation="interference"]')?.getAttribute("data-meaning");
    expect(meaningOf()).toBe("unknown");

    // A correction re-reads the Dataset in place: same id, a new Blueprint.
    const dataset = getImportedDataset(engine.sourceId)!;
    act(() =>
      useImportedDatasetStore.getState().add({
        ...dataset,
        blueprint: {
          ...dataset.blueprint,
          relations: dataset.blueprint.relations.map((relation) =>
            relation.name === "interference"
              ? { ...relation, character: "similarity" as const }
              : relation.name === "contains"
                ? { ...relation, character: "containment" as const, parentEnd: "source" as const, directed: true }
                : relation,
          ),
        },
      }),
    );

    expect(meaningOf()).toBe("similarity");
    expect(container.querySelector('[data-arrow][data-relation="interference"]')?.getAttribute("stroke-dasharray")).toBe("6 4");
    // Contains now reads from the Part group to its Parts: a thick line with a filled arrowhead.
    expect(screen.getByRole("button", { name: "contains, 2 links, Part group to Part" })).toBeTruthy();
    const contains = container.querySelector<SVGPathElement>('[data-arrow][data-relation="contains"]')!;
    expect(contains.getAttribute("data-meaning")).toBe("containment");
    expect(contains.getAttribute("stroke-dasharray")).toBeNull();
    expect(Number(contains.getAttribute("stroke-width"))).toBeGreaterThan(2);
    expect(contains.parentElement?.querySelector("polygon")?.getAttribute("fill")).toBe("currentColor");
  });

  it("opens the dock as a bottom sheet on a phone", async () => {
    setPhone(true);
    await importEngine();
    render(<BlueprintLens />);
    openLens();
    fireEvent.contextMenu(screen.getByRole("button", { name: "Part, 3 nodes" }));
    const dock = screen.getByRole("dialog", { name: "Part" });
    expect(dock.className).toContain("bottom-0");
    expect(dock.className).toContain("inset-x-0");
  });
  it("leaves keyboard focus where it was as it is shown: the Scene stays in reach", async () => {
    await importEngine();
    const toggle = document.createElement("button");
    document.body.appendChild(toggle);
    toggle.focus();

    render(<BlueprintLens />);
    openLens();

    expect(document.activeElement).toBe(toggle);
    document.body.removeChild(toggle);
  });

  it("stays on a relation when a re-read swaps its ends, and follows its new id", async () => {
    const engine = await importEngine();
    render(<BlueprintLens />);
    openLens();

    // Undirected, so its kinds in name order: Part to Part group.
    fireEvent.contextMenu(screen.getByRole("button", { name: "contains, 2 links, Part to Part group" }));
    const dock = screen.getByRole("dialog", { name: "Part · contains · Part group" });
    const before = useLensStore.getState().focus;
    within(dock).getByRole("button", { name: "Close" }).focus();

    // Corrected to contains: read from the Part group to its Parts, a new arrow id.
    const dataset = getImportedDataset(engine.sourceId)!;
    act(() =>
      useImportedDatasetStore.getState().add({
        ...dataset,
        blueprint: {
          ...dataset.blueprint,
          relations: dataset.blueprint.relations.map((relation) =>
            relation.name === "contains" ? { ...relation, character: "containment" as const, parentEnd: "source" as const, directed: true } : relation,
          ),
        },
      }),
    );

    const moved = screen.getByRole("dialog", { name: "Part group · contains · Part" });
    const after = useLensStore.getState().focus;
    expect(after?.type).toBe("relation");
    expect(after?.key).not.toBe(before?.key);
    expect(screen.getByRole("button", { name: "contains, 2 links, Part group to Part" }).getAttribute("aria-pressed")).toBe("true");
    // The reader stays where they were in the dock.
    expect(document.activeElement).toBe(within(moved).getByRole("button", { name: "Close" }));
  });

  it("closes the dock when what it was on leaves the Scene, and brings keyboard focus back to the map", async () => {
    await importEngine();
    await addWikidata();
    render(<BlueprintLens />);
    openLens();

    fireEvent.contextMenu(screen.getByRole("button", { name: "material, 2 nodes" }));
    expect(within(screen.getByRole("dialog", { name: "material" })).getByText("Kind in Wikidata")).toBeTruthy();

    act(() => useGraphStore.getState().removeSource("wd-1:lookup"));

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(useLensStore.getState().focus).toBeNull();
    expect(screen.queryByRole("button", { name: "material, 2 nodes" })).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Part, 3 nodes" }));
  });

  it("prefills one line for a double click on Query it", async () => {
    await importEngine();
    render(<BlueprintLens />);
    openLens();

    fireEvent.contextMenu(screen.getByRole("button", { name: "Part, 3 nodes" }));
    const queryIt = within(screen.getByRole("dialog")).getByRole("button", { name: "Query it" });
    fireEvent.click(queryIt);
    fireEvent.click(queryIt);

    await waitFor(() => expect(useLensStore.getState().focus).toBeNull());
    expect(useCommandPaletteStore.getState().isOpen).toBe(true);
    expect(useCommandPaletteStore.getState().query).toBe("highlight kind:Part");
  });

  it("says so, in place of Query it, when no query line can name what the dock is on", async () => {
    await importEngine();
    act(() => useSceneDataSourceStore.getState().attachSource("wd-1", "Wikidata", "wikidata"));
    await act(() =>
      useGraphStore.getState().ingest({ nodes: [{ id: "wd:Q1", label: "a thing", type: null }], links: [] }, { sourceId: "wd-1:lookup" }),
    );
    render(<BlueprintLens />);
    openLens();

    fireEvent.contextMenu(screen.getByRole("button", { name: "No kind, 1 node" }));
    const dock = screen.getByRole("dialog", { name: "No kind" });
    expect(within(dock).queryByRole("button", { name: "Query it" })).toBeNull();
    expect(within(dock).getByRole("status").textContent).toBe("This one can't be written as a query line yet.");
  });

  it("draws the map straight onto the Scene, with no card, across the entire screen", async () => {
    await importEngine();
    await addWikidata();
    act(() =>
      useSceneObstructionsStore
        .getState()
        .setObstructions({ width: 960, height: 640, top: 150, bottom: 480, rightDock: null }),
    );
    const { container } = render(<BlueprintLens />);
    openLens();

    // No card: nothing behind the marks, no border, and every press that misses them goes through.
    expect(container.querySelector("[data-blueprint-card]")).toBeNull();
    const map = mapOf(container);
    expect(map.className).not.toMatch(/\bbg-|\bborder\b|shadow/);
    expect(map.className).not.toContain("pointer-events-auto");
    // Always across the entire screen: full width and height.
    expect([map.style.width, map.style.height]).toEqual(["960px", "640px"]);

    // Every kind inside the map, under its controls.
    const height = 640 - CONTROLS_HEIGHT;
    for (const name of ["Part, 3 nodes", "Part group, 1 node", "material, 2 nodes"]) {
      const kind = circleOf(screen.getByRole("button", { name }));
      expect(kind.x - kind.r).toBeGreaterThanOrEqual(0);
      expect(kind.y - kind.r).toBeGreaterThanOrEqual(0);
      expect(kind.x + kind.r).toBeLessThanOrEqual(960);
      expect(kind.y + kind.r).toBeLessThanOrEqual(height);
    }
    // The layer clips, and is no scroll container for focus to scroll.
    expect(screen.getByRole("region", { name: "Blueprint" }).className).toContain("overflow-clip");
  });

  it("lays its kinds out in the emptiest corner of the Scene, drawn straight onto the whole canvas", async () => {
    await importEngine();
    await addWikidata();
    act(() =>
      useSceneObstructionsStore
        .getState()
        .setObstructions({ width: 960, height: 640, top: 150, bottom: 480, rightDock: null }),
    );
    const { container } = render(<BlueprintLens />);
    openLens();

    // Still no card and across the entire screen: presses that miss the marks reach the Scene.
    const map = mapOf(container);
    expect([map.style.width, map.style.height]).toEqual(["960px", "640px"]);
    expect(map.className).not.toContain("pointer-events-auto");
    // But its kinds sit in a corner (with no nodes on screen, the top right), not across it all.
    for (const name of ["Part, 3 nodes", "Part group, 1 node", "material, 2 nodes"]) {
      const kind = circleOf(screen.getByRole("button", { name }));
      expect(kind.x - kind.r).toBeGreaterThanOrEqual(960 / 2 - 64);
    }
  });

  it("starts its title and controls under the Workspace card, not on it", async () => {
    await importEngine();
    act(() =>
      useSceneObstructionsStore.getState().setObstructions({
        width: 960,
        height: 640,
        top: 150,
        bottom: 480,
        rightDock: null,
        cards: [
          { x: 12, y: 12, width: 208, height: 42 },
          { x: 860, y: 70, width: 80, height: 80 },
        ],
      }),
    );
    const { container } = render(<BlueprintLens />);
    openLens();
    expect(container.querySelector<HTMLElement>("[data-blueprint-controls]")!.style.top).toBe("54px");
  });

  it("spreads its kinds across the room its corner gives it", async () => {
    await importEngine();
    await addWikidata();
    render(<BlueprintLens />);
    openLens();
    const centres = ["Part, 3 nodes", "Part group, 1 node", "material, 2 nodes"].map((name) =>
      circleOf(screen.getByRole("button", { name })),
    );
    const xs = centres.map((centre) => centre.x);
    // The test DOM's Scene is 960 px wide, and the map is laid out in a quarter of it, some 430 px
    // across: the kinds span well over half of that.
    expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan(215);
  });

  it("lights what the pointer is on, dims the rest, and previews its nodes in the Scene", async () => {
    const engine = await importEngine();
    await addWikidata();
    const { container } = render(<BlueprintLens />);
    openLens();
    const part = screen.getByRole("button", { name: "Part, 3 nodes" });
    const material = screen.getByRole("button", { name: "material, 2 nodes" });
    const madeFrom = screen.getByRole("button", { name: "made from material, 1 link, material to material" });
    expect(container.querySelectorAll('[data-dimmed="true"]')).toHaveLength(0);

    fireEvent.pointerEnter(part);
    // Part, its arrows and the kinds at their other ends stay; Wikidata's kind and arrow dim.
    expect(part.getAttribute("data-dimmed")).toBeNull();
    expect(screen.getByRole("button", { name: "Part group, 1 node" }).getAttribute("data-dimmed")).toBeNull();
    expect(screen.getByRole("button", { name: "interference, 2 links, Part to Part" }).getAttribute("data-dimmed")).toBeNull();
    expect(material.getAttribute("data-dimmed")).toBe("true");
    expect(madeFrom.getAttribute("data-dimmed")).toBe("true");
    expect(container.querySelector('[data-arrow][data-relation="made from material"]')?.getAttribute("data-dimmed")).toBe("true");
    // Its nodes light up in the Scene under the map.
    expect([...useOntologyPreviewStore.getState().previewedNodeIds].sort()).toEqual(
      [`${engine.sourceId}:p1`, `${engine.sourceId}:p2`, `${engine.sourceId}:p3`].sort(),
    );

    // An arrow previews its links and their ends.
    fireEvent.pointerLeave(part);
    fireEvent.pointerEnter(madeFrom);
    expect([...useOntologyPreviewStore.getState().previewedNodeIds].sort()).toEqual(["wd:Q11427", "wd:Q677"]);
    expect(useOntologyPreviewStore.getState().previewedEdgeKeys.size).toBe(1);
    expect(part.getAttribute("data-dimmed")).toBe("true");

    // Leaving clears the preview and the dimming.
    fireEvent.pointerLeave(madeFrom);
    expect(useOntologyPreviewStore.getState().previewedNodeIds.size).toBe(0);
    expect(container.querySelectorAll('[data-dimmed="true"]')).toHaveLength(0);
  });

  it("lights a kind reached with the keyboard too", async () => {
    await importEngine();
    await addWikidata();
    render(<BlueprintLens />);
    openLens();
    fireEvent.focus(screen.getByRole("button", { name: "material, 2 nodes" }));
    expect(screen.getByRole("button", { name: "Part, 3 nodes" }).getAttribute("data-dimmed")).toBe("true");
  });

  it("drags a kind to move it, the others settling around it, without hiding it", async () => {
    const engine = await importEngine();
    await addWikidata();
    render(<BlueprintLens />);
    openLens();
    const part = () => screen.getByRole("button", { name: "Part, 3 nodes" });
    const start = circleOf(part());
    const target = { x: 480, y: 280 };

    fireEvent.pointerDown(part(), { pointerId: 1, button: 0, clientX: 100, clientY: 100 });
    fireEvent.pointerMove(part(), { pointerId: 1, clientX: 100 + target.x - start.x, clientY: 100 + target.y - start.y });
    expect(part().getAttribute("data-dragging")).toBe("true");
    fireEvent.pointerUp(part(), { pointerId: 1 });
    fireEvent.click(part());

    expect(circleOf(part())).toMatchObject(target);
    expect(useLensStore.getState().pins).toHaveProperty(lensKindKey({ sourceId: engine.sourceId, key: "Part" }));
    // The drag's click didn't hide it; a plain press still does.
    expect(part().getAttribute("data-inactive")).toBeNull();
    fireEvent.pointerDown(part(), { pointerId: 2, button: 0, clientX: 10, clientY: 10 });
    fireEvent.pointerUp(part(), { pointerId: 2 });
    fireEvent.click(part());
    expect(part().getAttribute("data-inactive")).toBe("true");
    fireEvent.click(part());
    expect(screen.queryByRole("dialog")).toBeNull();

    // Nothing else sits on it.
    for (const name of ["Part group, 1 node", "material, 2 nodes"]) {
      const other = circleOf(screen.getByRole("button", { name }));
      expect(Math.hypot(other.x - target.x, other.y - target.y)).toBeGreaterThan(other.r + circleOf(part()).r);
    }
  });

  it("moves a kind with the arrow keys, four times as far with Shift, and resets the layout", async () => {
    await importEngine();
    render(<BlueprintLens />);
    openLens();
    const part = () => screen.getByRole("button", { name: "Part, 3 nodes" });
    expect(part().getAttribute("aria-describedby")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Reset layout" })).toBeNull();
    const start = circleOf(part());

    fireEvent.keyDown(part(), { key: "ArrowLeft" });
    fireEvent.keyDown(part(), { key: "ArrowDown", shiftKey: true });
    const moved = circleOf(part());
    expect(moved.x).toBeCloseTo(start.x - 24, 0);
    expect(moved.y).toBeCloseTo(start.y + 96, 0);

    fireEvent.click(screen.getByRole("button", { name: "Reset layout" }));
    expect(useLensStore.getState().pins).toEqual({});
    expect(document.activeElement).toBe(part());
    expect(circleOf(part())).toEqual(start);
    expect(screen.queryByRole("button", { name: "Reset layout" })).toBeNull();
  });

  it("hides from its own ✕, and comes back as it was left", async () => {
    await importEngine();
    render(<BlueprintLens />);
    openLens();
    fireEvent.keyDown(screen.getByRole("button", { name: "Part, 3 nodes" }), { key: "ArrowUp" });
    const moved = circleOf(screen.getByRole("button", { name: "Part, 3 nodes" }));

    fireEvent.click(screen.getByRole("button", { name: "Hide the Blueprint" }));
    expect(useLensStore.getState().open).toBe(false);
    expect(screen.queryByRole("region", { name: "Blueprint" })).toBeNull();

    openLens();
    expect(circleOf(screen.getByRole("button", { name: "Part, 3 nodes" }))).toEqual(moved);
  });

  it("passes the wheel over a kind to the Scene's canvas, so it still zooms", async () => {
    await importEngine();
    const canvas = document.createElement("canvas");
    canvas.dataset.sceneCanvas = "true";
    document.body.appendChild(canvas);
    const wheel = vi.fn((event: WheelEvent) => [event.deltaY, event.clientX]);
    canvas.addEventListener("wheel", wheel);

    render(<BlueprintLens />);
    openLens();
    const forwarded = fireEvent.wheel(screen.getByRole("button", { name: "Part, 3 nodes" }), { deltaY: 120, clientX: 300, clientY: 200 });

    expect(wheel).toHaveBeenCalledTimes(1);
    expect(wheel.mock.results[0]?.value).toEqual([120, 300]);
    // The page itself doesn't scroll.
    expect(forwarded).toBe(false);
    document.body.removeChild(canvas);
  });
});

describe("BlueprintLens: a correction made in the dock (#159 live check, Oct 1)", () => {
  /**
   * Every focus the lens store held while `run` ran. A re-read takes the Dataset's nodes out of
   * the Scene and puts them back: a dock that closed for that moment shows here as a null.
   */
  const focusesDuring = async (run: () => Promise<void>) => {
    const seen: (string | null)[] = [];
    const unsubscribe = useLensStore.subscribe((state) => seen.push(state.focus?.key ?? null));
    try {
      await run();
    } finally {
      unsubscribe();
    }
    return seen;
  };

  /** Picks a meaning on the dock's meaning chip and waits for the re-read to land in the Dataset. */
  const pickMeaning = async (sourceId: string, relation: string, word: RegExp, meaning: string) => {
    fireEvent.click(screen.getByRole("dialog").querySelector<HTMLElement>(`[data-chip="meaning|${relation}"]`)!);
    fireEvent.click(await screen.findByRole("menuitemradio", { name: word }));
    await waitFor(() =>
      expect(getImportedDataset(sourceId)?.fileMapping.readings.relations).toContainEqual(
        expect.objectContaining({ relation, meaning }),
      ),
    );
  };

  /** Renames a kind or relation from the dock's chip and waits for the re-read to land in the Dataset. */
  const rename = async (chip: string, name: string, landed: () => void) => {
    fireEvent.click(screen.getByRole("dialog").querySelector<HTMLElement>(`[data-chip="${chip}"]`)!);
    const field = await screen.findByRole("textbox", { name: "New name" });
    fireEvent.change(field, { target: { value: name } });
    fireEvent.submit(field.closest("form")!);
    await waitFor(landed);
  };

  /** The re-read is over once the Scene holds the Dataset's nodes again and nothing is reading. */
  const settled = async (nodes: number) => {
    await waitFor(() => expect(useGraphStore.getState().brain.graph.order).toBe(nodes));
    await waitFor(() => expect(screen.queryByText("Reading…")).toBeNull());
  };

  it("keeps the dock on a relation whose meaning it corrects, through the re-read", async () => {
    const engine = await importEngine();
    const { container } = render(<BlueprintLens />);
    openLens();
    fireEvent.contextMenu(screen.getByRole("button", { name: "interference, 2 links, Part to Part" }));
    const before = useLensStore.getState().focus;
    const dock = screen.getByRole("dialog", { name: "Part · interference · Part" });

    const seen = await focusesDuring(async () => {
      await pickMeaning(engine.sourceId, "interference", /is like/, "similarity");
      await settled(4);
    });

    expect(seen).not.toContain(null);
    expect(useLensStore.getState().focus).toEqual(before);
    // The same dock all through: never taken down and put back, so the reader keeps their place in it.
    expect(screen.getByRole("dialog", { name: "Part · interference · Part" })).toBe(dock);
    expect(container.querySelector('[data-arrow][data-relation="interference"]')?.getAttribute("data-meaning")).toBe("similarity");
  });

  it("keeps the dock on the map's arrow whose ends a correction swaps (contains to is like)", async () => {
    const engine = await importEngine();
    render(<BlueprintLens />);
    openLens();
    // Corrected to contains first, so it reads from the Part group to its Parts.
    fireEvent.contextMenu(screen.getByRole("button", { name: "contains, 2 links, Part to Part group" }));
    await pickMeaning(engine.sourceId, "contains", /^contains/, "containment");
    await settled(4);
    expect(screen.getByRole("dialog", { name: "Part group · contains · Part" })).toBeTruthy();

    const seen = await focusesDuring(async () => {
      await pickMeaning(engine.sourceId, "contains", /is like/, "similarity");
      await settled(4);
    });

    expect(seen).not.toContain(null);
    // Undirected again: its kinds in name order, the dock on the same arrow under its new id.
    expect(screen.getByRole("dialog", { name: "Part · contains · Part group" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "contains, 2 links, Part to Part group" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("follows a kind the dock renames, and stays on it under its new name", async () => {
    const engine = await importEngine();
    render(<BlueprintLens />);
    openLens();
    fireEvent.contextMenu(screen.getByRole("button", { name: "Part, 3 nodes" }));

    const seen = await focusesDuring(async () => {
      await rename("rename|Part", "Component", () =>
        expect(getImportedDataset(engine.sourceId)?.fileMapping.readings.kinds).toContainEqual(
          expect.objectContaining({ kind: "Part", rename: "Component" }),
        ),
      );
      await settled(4);
    });

    expect(seen).not.toContain(null);
    expect(useLensStore.getState().focus).toEqual({ sourceId: engine.sourceId, type: "kind", key: "Component" });
    expect(screen.getByRole("dialog", { name: "Component" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Component, 3 nodes" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("follows a relation the dock renames", async () => {
    const engine = await importEngine();
    render(<BlueprintLens />);
    openLens();
    fireEvent.contextMenu(screen.getByRole("button", { name: "interference, 2 links, Part to Part" }));

    const seen = await focusesDuring(async () => {
      await rename("renamerel|interference", "overlaps", () =>
        expect(getImportedDataset(engine.sourceId)?.fileMapping.readings.relations).toContainEqual(
          expect.objectContaining({ relation: "interference", rename: "overlaps" }),
        ),
      );
      await settled(4);
    });

    expect(seen).not.toContain(null);
    expect(screen.getByRole("dialog", { name: "Part · overlaps · Part" })).toBeTruthy();
  });

  it("leaves no mark lit but what the dock is on once the re-read is over, a live Dataset first in the Scene", async () => {
    await addWikidata();
    const engine = await importEngine();
    render(<BlueprintLens />);
    openLens();
    fireEvent.contextMenu(screen.getByRole("button", { name: "interference, 2 links, Part to Part" }));

    await pickMeaning(engine.sourceId, "interference", /is like/, "similarity");
    await settled(6);

    // Lit as the dock's arrow lights it: its kind and its chip; the live kind is the one dimmed.
    expect(screen.getByRole("button", { name: "Part, 3 nodes" }).getAttribute("data-dimmed")).toBeNull();
    expect(screen.getByRole("button", { name: "interference, 2 links, Part to Part" }).getAttribute("data-dimmed")).toBeNull();
    expect(screen.getByRole("button", { name: "material, 2 nodes" }).getAttribute("data-dimmed")).toBe("true");
    expect(document.activeElement).not.toBe(screen.getByRole("button", { name: "material, 2 nodes" }));
  });

  it("lights nothing with the keyboard focus it hands back to the map as the dock goes", async () => {
    await importEngine();
    await addWikidata();
    const { container } = render(<BlueprintLens />);
    openLens();
    fireEvent.contextMenu(screen.getByRole("button", { name: "material, 2 nodes" }));

    act(() => useGraphStore.getState().removeSource("wd-1:lookup"));

    // Focus is on the map's first kind, but nothing was pointed at: nothing dims, nothing previews.
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Part, 3 nodes" }));
    expect(container.querySelectorAll('[data-dimmed="true"]')).toHaveLength(0);
    expect(useOntologyPreviewStore.getState().previewedNodeIds.size).toBe(0);
  });

  it("lights nothing on the kind Query it hands focus back to, so the line's own result is what lights the Scene", async () => {
    await importEngine();
    const { container } = render(<BlueprintLens />);
    openLens();
    const kind = screen.getByRole("button", { name: "Part, 3 nodes" });
    fireEvent.contextMenu(kind);
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Query it" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(document.activeElement).toBe(kind);
    expect(container.querySelectorAll('[data-dimmed="true"]')).toHaveLength(0);
    expect(useOntologyPreviewStore.getState().previewedNodeIds.size).toBe(0);
  });

  it("hides a kind from the Scene on a click and shows it on the next, opening its dock only from the context menu", async () => {
    await importEngine();
    render(<BlueprintLens />);
    openLens();

    const kind = screen.getByRole("button", { name: "Part, 3 nodes" });
    fireEvent.click(kind);
    expect(kind.getAttribute("data-inactive")).toBe("true");
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(kind);
    expect(kind.getAttribute("data-inactive")).toBeNull();

    const menu = fireEvent.contextMenu(kind);
    // The context menu opens the dock, never the browser's own menu.
    expect(menu).toBe(false);
    expect(screen.getByRole("dialog", { name: "Part" })).toBeTruthy();
  });

  it("hides a relation on a click on its chip or its line, and shows it on the next", async () => {
    await importEngine();
    const { container } = render(<BlueprintLens />);
    openLens();

    const chip = screen.getByRole("button", { name: "interference, 2 links, Part to Part" });
    fireEvent.click(chip);
    expect(chip.getAttribute("data-inactive")).toBe("true");
    expect(screen.queryByRole("dialog")).toBeNull();

    const line = container.querySelector<SVGPathElement>('[data-relation="interference"]')!;
    fireEvent.click(line.parentElement!.querySelector("[data-arrow-hit]")!);
    expect(chip.getAttribute("data-inactive")).toBeNull();

    fireEvent.contextMenu(line.parentElement!.querySelector("[data-arrow-hit]")!);
    expect(screen.getByRole("dialog", { name: "Part · interference · Part" })).toBeTruthy();
  });

  it("tucks every chip away until its arrow or one of its kinds is pointed at", async () => {
    await importEngine();
    render(<BlueprintLens />);
    openLens();

    const chip = screen.getByRole("button", { name: "interference, 2 links, Part to Part" });
    expect(chip.getAttribute("data-tucked")).toBe("true");
    const kind = screen.getByRole("button", { name: "Part, 3 nodes" });
    fireEvent.pointerEnter(kind);
    expect(chip.getAttribute("data-tucked")).toBeNull();
    fireEvent.pointerLeave(kind);
    expect(chip.getAttribute("data-tucked")).toBe("true");
  });
});
