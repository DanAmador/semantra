// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { cleanup, fireEvent, render, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { BlueprintFace, type MapPick } from "./BlueprintFace";
import { blueprintMapView } from "./overviewModel";

import { useGraphStore } from "@/entities/brain/store";
// Boot-time registration, as main.tsx does it.
import "@/entities/query/lib/connectors";
import { getImportedDataset, useImportedDatasetStore } from "@/entities/query/lib/importedConnector/datasetStore";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import type { MapView } from "@/features/datasets/mapping/mappingView";
import { importGraphFile } from "@/features/datasets/model/importGraph";
import { GRAPHIFY_SAMPLE } from "@/features/datasets/model/sampleGraphs";
import type { DatasetPageTarget } from "@/features/workspace-pages/datasetPage";

/**
 * The Blueprint on a Dataset's card (#204), over the bundled sample: the one Dataset every
 * newcomer has, with 468 of its 515 links inside one kind. jsdom lays nothing out, so the map's
 * box is given the width a card has at 1280 px and at 390 px.
 */

// From the package's root, where the suite runs: under jsdom `import.meta.url` is no file URL.
const SAMPLE_TEXT = readFileSync(resolve(process.cwd(), "public/samples", GRAPHIFY_SAMPLE.fileName), "utf8");

/** A desktop card's map, and a phone's. */
const WIDTHS = [478, 356] as const;

let width = 478;
const clientWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientWidth");

const sampleView = async (): Promise<MapView> => {
  const imported = await importGraphFile({ name: GRAPHIFY_SAMPLE.fileName, text: SAMPLE_TEXT });
  return blueprintMapView(getImportedDataset(imported.sourceId)!.blueprint, "sample");
};

const renderFace = (view: MapView, hrefOf?: (table: NonNullable<DatasetPageTarget["table"]>) => string | null) =>
  render(
    <MemoryRouter>
      <BlueprintFace view={view} label="Blueprint of the sample" eyebrow="Blueprint" empty="Nothing" hrefOf={hrefOf} />
    </MemoryRouter>,
  );

interface Chip {
  words: string;
  links: number;
  drawn: boolean;
  element: HTMLElement;
}

const chipsOf = (container: HTMLElement): Chip[] =>
  Array.from(container.querySelectorAll<HTMLElement>("[data-arrow-chip]"), (element) => ({
    words: element.querySelector("[title]")!.getAttribute("title")!,
    links: Number(element.getAttribute("data-links")),
    drawn: element.getAttribute("data-tucked") !== "true",
    element,
  })).sort((a, b) => b.links - a.links);

/** A drawn chip's box on the map, from where it was put and how wide its words are. */
const boxOf = (chip: Chip) => {
  const half = (chip.words.length * 6.1 + 14) / 2;
  const x = parseFloat(chip.element.style.left);
  const y = parseFloat(chip.element.style.top);
  return { left: x - half, right: x + half, top: y - 9, bottom: y + 9 };
};

beforeEach(() => {
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => width });
  useNamedQueryStore.getState().clear();
  useSceneDataSourceStore.getState().clearAll();
  useGraphStore.getState().resetScene();
  useImportedDatasetStore.getState().clear();
});

afterEach(() => {
  cleanup();
  if (clientWidth) Object.defineProperty(HTMLElement.prototype, "clientWidth", clientWidth);
});

describe("BlueprintFace, over the bundled sample", () => {
  it.each(WIDTHS)("draws the chips of the three arrows with the most links at %i px, the loop on its largest kind first", async (w) => {
    width = w;
    const { container } = renderFace(await sampleView());
    const chips = chipsOf(container);
    expect(chips).toHaveLength(15);

    const [first, second, third] = chips;
    // Nine relations inside `code`, folded into one loop: 468 of the sample's 515 links.
    expect(first).toMatchObject({ words: "9 within code · 468", links: 468, drawn: true });
    expect(second!.drawn).toBe(true);
    expect(third!.drawn).toBe(true);

    // What is drawn stands for nearly all of the Dataset's links: only small relations give way.
    const links = (shown: readonly Chip[]) => shown.reduce((sum, chip) => sum + chip.links, 0);
    const drawn = chips.filter((chip) => chip.drawn);
    expect(links(chips)).toBe(515);
    expect(links(drawn) / links(chips)).toBeGreaterThan(0.95);
    expect(Math.max(...chips.filter((chip) => !chip.drawn).map((chip) => chip.links))).toBeLessThanOrEqual(2);
  });

  it.each(WIDTHS)("keeps every drawn chip inside the map and off the kinds' circles at %i px", async (w) => {
    width = w;
    const { container } = renderFace(await sampleView());
    const height = parseFloat(container.querySelector<HTMLElement>("[data-blueprint-face] > div")!.style.height);
    const circles = Array.from(container.querySelectorAll<HTMLElement>("[data-kind]"), (kind) => {
      const left = parseFloat(kind.style.left);
      const top = parseFloat(kind.style.top);
      return { left, top, right: left + parseFloat(kind.style.width), bottom: top + parseFloat(kind.style.height) };
    });
    const drawn = chipsOf(container).filter((chip) => chip.drawn);
    expect(drawn.length).toBeGreaterThanOrEqual(3);
    for (const chip of drawn) {
      const box = boxOf(chip);
      expect(box.left).toBeGreaterThanOrEqual(0);
      expect(box.right).toBeLessThanOrEqual(w);
      expect(box.top).toBeGreaterThanOrEqual(0);
      expect(box.bottom).toBeLessThanOrEqual(height);
      for (const circle of circles) {
        const overlaps = box.left < circle.right && circle.left < box.right && box.top < circle.bottom && circle.top < box.bottom;
        expect(overlaps, `${chip.words} on a kind's circle`).toBe(false);
      }
    }
  });

  it("names every relation to a screen reader, drawn or not, and a chip nobody sees is a link like the rest, out of the Tab order", async () => {
    width = 356;
    const view = await sampleView();
    // The seam to a Dataset's page, switched on (#205).
    const { container } = renderFace(view, (table) => `/page?${table.type}=${table.key}`);
    const chips = chipsOf(container);
    const tucked = chips.filter((chip) => !chip.drawn);
    expect(tucked.length).toBeGreaterThan(0);
    for (const chip of tucked) {
      const links = within(chip.element).getAllByRole("link");
      expect(links).toHaveLength(1);
      expect(links[0]!.getAttribute("tabindex")).toBe("-1");
      // Its facts, as words: what it is called, how many links, and what it joins.
      expect(chip.element.textContent).toContain(chip.words);
      expect(chip.element.textContent).toMatch(/: \S/);
    }
    for (const chip of chips.filter((candidate) => candidate.drawn)) {
      expect(within(chip.element).getAllByRole("link")).toHaveLength(1);
    }
  });

  // #205: a Dataset's page draws the same map at full size, where a pick lights up its sentence.
  it("picks a kind or a relation on a page's map, lights it up, and makes no link", async () => {
    width = 900;
    const view = await sampleView();
    const onPick = vi.fn<(pick: MapPick) => void>();
    const { container, rerender } = render(
      <MemoryRouter>
        <BlueprintFace view={view} label="Blueprint of the sample" empty="Nothing" heightOf={() => 560} onPick={onPick} />
      </MemoryRouter>,
    );
    const face = within(container);
    expect(container.querySelector("figcaption")).toBeNull();
    expect(container.querySelector<HTMLElement>("[data-blueprint-face] > div")!.style.height).toBe("560px");
    expect(face.queryAllByRole("link")).toHaveLength(0);

    fireEvent.click(face.getByRole("button", { name: /^concept, 30/ }));
    expect(onPick).toHaveBeenLastCalledWith({ type: "kind", key: "concept" });
    // A fold stands for its kind's own relations: it picks the kind.
    fireEvent.click(face.getByRole("button", { name: /^9 within code/ }));
    expect(onPick).toHaveBeenLastCalledWith({ type: "kind", key: "code" });

    rerender(
      <MemoryRouter>
        <BlueprintFace
          view={view}
          label="Blueprint of the sample"
          empty="Nothing"
          heightOf={() => 560}
          picked={{ type: "kind", key: "concept" }}
          onPick={onPick}
        />
      </MemoryRouter>,
    );
    expect(face.getByRole("button", { name: /^concept, 30/ }).getAttribute("aria-pressed")).toBe("true");
    expect(face.getByRole("button", { name: /^code, 351/ }).getAttribute("aria-pressed")).toBe("false");

    // A fold chip picks its kind, and says so while that kind is picked.
    rerender(
      <MemoryRouter>
        <BlueprintFace view={view} label="Blueprint of the sample" empty="Nothing" heightOf={() => 560} picked={{ type: "kind", key: "code" }} onPick={onPick} />
      </MemoryRouter>,
    );
    expect(face.getByRole("button", { name: /^9 within code/ }).getAttribute("aria-pressed")).toBe("true");
  });

  it("keeps a chip it has no room for a button, out of the Tab order", async () => {
    width = 356;
    const view = await sampleView();
    const { container } = render(
      <MemoryRouter>
        <BlueprintFace view={view} label="Blueprint of the sample" empty="Nothing" onPick={() => {}} />
      </MemoryRouter>,
    );
    const chips = chipsOf(container);
    const tucked = chips.filter((chip) => !chip.drawn);
    expect(tucked.length).toBeGreaterThan(0);
    for (const chip of tucked) {
      const buttons = within(chip.element).getAllByRole("button");
      expect(buttons).toHaveLength(1);
      expect(buttons[0]!.getAttribute("tabindex")).toBe("-1");
    }
    for (const chip of chips.filter((candidate) => candidate.drawn)) {
      expect(within(chip.element).getAllByRole("button")).toHaveLength(1);
    }
  });
});
