// @vitest-environment jsdom
import {
  inferBlueprint,
  readyMappingById,
  summarizeBlueprint,
  type BlueprintGraph,
  type BlueprintSummary,
} from "@semantra/core";
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

// Boot-time registration, as main.tsx does it.
import "@/entities/query/lib/connectors";

import { importBike, resetImports } from "./__fixtures__/importedDatasets";
import { BlueprintPreview, PREVIEW_WORDS } from "./BlueprintPreview";
import { mappingView, summaryView } from "./mappingView";
import { RelationMap } from "./RelationMap";

/** The Blueprint drawn from a summary alone (#193): no files, no Dataset. */

beforeEach(resetImports);
afterEach(cleanup);

/** A CAD model's summary: two kinds, a containment, and three contact relations within Part. */
const MODEL: BlueprintSummary = {
  kinds: [{ name: "Part" }, { name: "Part group" }],
  relations: [
    { name: "clearance", character: "unknown", pairs: [{ from: "Part", to: "Part" }] },
    {
      name: "contains",
      character: "containment",
      parentEnd: "source",
      pairs: [
        { from: "Part group", to: "Part" },
        { from: "Part group", to: "Part group" },
      ],
    },
    { name: "interference", character: "unknown", pairs: [{ from: "Part", to: "Part" }] },
    { name: "physical_contact", character: "unknown", pairs: [{ from: "Part", to: "Part" }] },
  ],
};

/** Links that run from the child to its parent: each Employee is `part_of` a Manager. */
const REPORTING: BlueprintSummary = {
  kinds: [{ name: "Employee" }, { name: "Manager" }],
  relations: [
    { name: "mentors", character: "dependency", pairs: [{ from: "Manager", to: "Employee" }] },
    { name: "part_of", character: "containment", parentEnd: "target", pairs: [{ from: "Employee", to: "Manager" }] },
  ],
};

const arrowsOf = (container: HTMLElement) =>
  Array.from(container.querySelectorAll("path[data-arrow]"), (path) => [
    path.getAttribute("data-relation"),
    path.getAttribute("data-meaning"),
  ]);

const chipText = (chip: Element | null) => chip?.querySelector("[data-chip-text]")?.textContent;

describe("summaryView", () => {
  it("is the summary's kinds and relations in its own order, keyed by name, without counts", () => {
    expect(summaryView(MODEL, "Assembly")).toEqual({
      title: "Assembly",
      kinds: [
        { key: "Part", name: "Part" },
        { key: "Part group", name: "Part group" },
      ],
      relations: [
        { key: "clearance", name: "clearance", meaning: "unknown", pairs: [{ from: "Part", to: "Part" }] },
        {
          key: "contains",
          name: "contains",
          meaning: "containment",
          parentEnd: "source",
          pairs: [
            { from: "Part group", to: "Part" },
            { from: "Part group", to: "Part group" },
          ],
        },
        { key: "interference", name: "interference", meaning: "unknown", pairs: [{ from: "Part", to: "Part" }] },
        { key: "physical_contact", name: "physical_contact", meaning: "unknown", pairs: [{ from: "Part", to: "Part" }] },
      ],
    });
  });

  it("gives a kind and a relation without a name the words the Mapping panel uses", () => {
    const view = summaryView({
      kinds: [{ name: "" }],
      relations: [{ name: "", character: "dependency", pairs: [{ from: "", to: "" }] }],
    });
    expect(view.kinds).toEqual([{ key: "", name: "Node" }]);
    expect(view.relations[0]).toMatchObject({ key: "", name: "link" });
  });

  it("keeps which end of a containment is the parent, and gives no other relation one", () => {
    const view = summaryView(REPORTING);
    expect(view.relations.map((relation) => [relation.key, relation.parentEnd])).toEqual([
      ["mentors", undefined],
      ["part_of", "target"],
    ]);
  });
});

describe("BlueprintPreview", () => {
  it("draws a circle per kind and an arrow per relation from a summary alone", () => {
    const { container } = render(<BlueprintPreview summary={MODEL} />);
    const kinds = within(screen.getByRole("list", { name: "Kinds" })).getAllByRole("listitem");
    expect(kinds.map((kind) => kind.textContent)).toEqual(["Part", "Part group"]);
    // Part group contains Part, and Part group; Part's three contact relations fold into one loop.
    expect(arrowsOf(container)).toEqual([
      ["contains", "containment"],
      ["contains", "containment"],
      ["", "unknown"],
    ]);
    // A containment has a direction: each of its arrows has a head. The fold of contacts has none.
    expect(container.querySelectorAll("polygon")).toHaveLength(2);
    const chips = within(screen.getByRole("list", { name: "Relations" })).getAllByRole("listitem");
    expect(chips.map(chipText)).toEqual(["contains", "contains", "3 within Part"]);
  });

  it("says each arrow's ends and meaning in words, for a screen reader", () => {
    render(<BlueprintPreview summary={MODEL} />);
    const chips = within(screen.getByRole("list", { name: "Relations" })).getAllByRole("listitem");
    expect(chips.map((chip) => chip.textContent)).toEqual([
      "contains: Part group contains Part",
      "contains: Part group contains Part group",
      "3 within Part: clearance, interference, physical_contact",
    ]);
  });

  it("says a containment from its parent, whichever way its links run", () => {
    const { container } = render(<BlueprintPreview summary={REPORTING} />);
    const chips = within(screen.getByRole("list", { name: "Relations" })).getAllByRole("listitem");
    // `part_of` runs from Employee to Manager, and the Manager is the parent.
    expect(chips.map((chip) => chip.textContent)).toEqual([
      "mentors: Manager depends on Employee",
      "part_of: Manager contains Employee",
    ]);
    // The arrow is still drawn the way the links run, as the Mapping panel's map draws it.
    expect(arrowsOf(container)).toEqual([
      ["mentors", "dependency"],
      ["part_of", "containment"],
    ]);
  });

  it("is only to look at: nothing in it is pressed, and it shows no counts", () => {
    const { container } = render(<BlueprintPreview summary={MODEL} />);
    expect(screen.queryAllByRole("button")).toHaveLength(0);
    expect(container.querySelectorAll("select, input, [tabindex]")).toHaveLength(0);
    for (const kind of container.querySelectorAll("[data-kind]")) expect(kind.textContent).not.toMatch(/\d/);
    // The one number is how many relations a loop stands for.
    expect(container.textContent?.match(/\d+/g)).toEqual(["3"]);
  });

  it("keeps every chip inside the map, at the width it has in the Datasets drawer", () => {
    // jsdom measures nothing: the map is drawn at its fallback width, narrower than the drawer's.
    const width = 320;
    const { container } = render(<BlueprintPreview summary={MODEL} />);
    const chips = Array.from(container.querySelectorAll<HTMLElement>("[data-arrow-chip]"));
    expect(chips).toHaveLength(3);
    for (const chip of chips) {
      // 10 px mono letters are 6 px wide; the chip adds 14 px of padding and border.
      const half = ((chipText(chip)?.length ?? 0) * 6 + 14) / 2;
      const [x, y] = [parseFloat(chip.style.left), parseFloat(chip.style.top)];
      expect(x - half).toBeGreaterThanOrEqual(0);
      expect(x + half).toBeLessThanOrEqual(width);
      expect(y - 9).toBeGreaterThanOrEqual(0);
      expect(y + 9).toBeLessThanOrEqual(190);
    }
  });

  it("cuts a name wider than the map with an ellipsis, and keeps the whole name for a pointer and a screen reader", () => {
    const long = "is_the_long_standing_upstream_supplier_of_record_for_every_assembly_of";
    render(
      <BlueprintPreview
        summary={{
          kinds: [{ name: "Part" }, { name: "Vendor" }],
          relations: [{ name: long, character: "dependency", pairs: [{ from: "Vendor", to: "Part" }] }],
        }}
      />,
    );
    const chip = within(screen.getByRole("list", { name: "Relations" })).getByRole("listitem");
    // Its 70 letters would run to some 440 px: the chip is as wide as the 320 px map, less the air
    // at its edges, in the map's middle, and its words end in an ellipsis (`truncate`).
    expect(chip.style.maxWidth).toBe("316px");
    expect(chip.className).toContain("truncate");
    expect(parseFloat(chip.style.left)).toBe(160);
    expect(chip.querySelector("[data-chip-text]")?.getAttribute("title")).toBe(long);
    expect(chip.textContent).toBe(`${long}: Vendor depends on Part`);
  });

  it("says plainly that it is a preview", () => {
    render(<BlueprintPreview summary={MODEL} />);
    const figure = screen.getByRole("figure", { name: "Blueprint preview" });
    const caption = within(figure).getByText(PREVIEW_WORDS.caption);
    expect(caption.tagName).toBe("FIGCAPTION");
    expect(caption.textContent).toMatch(/^Preview\./);
    for (const words of Object.values(PREVIEW_WORDS)) expect(words).not.toMatch(/[–—]/);
  });

  it("is drawn taller where it has the room, its kinds and chips spread over that height (#195)", () => {
    const height = 280;
    const small = render(<BlueprintPreview summary={MODEL} />);
    const kindTops = (container: HTMLElement) =>
      Array.from(container.querySelectorAll<HTMLElement>("[data-kind]"), (kind) =>
        Math.round(parseFloat(kind.style.top) + parseFloat(kind.style.height) / 2),
      );
    // Two kinds sit side by side, on the map's middle line.
    expect(kindTops(small.container)).toEqual([95, 95]);
    cleanup();

    const { container } = render(<BlueprintPreview summary={MODEL} height={height} />);
    expect(container.querySelector("svg")?.getAttribute("viewBox")).toBe(`0 0 320 ${height}`);
    expect(kindTops(container)).toEqual([140, 140]);
    for (const chip of container.querySelectorAll<HTMLElement>("[data-arrow-chip]")) {
      const y = parseFloat(chip.style.top);
      expect(y - 9).toBeGreaterThanOrEqual(0);
      expect(y + 9).toBeLessThanOrEqual(height);
    }
  });

  it("says what it is told under the drawing in place of its own words, or nothing (#195)", () => {
    render(<BlueprintPreview summary={MODEL} caption="A sample. It fills in as you fetch." />);
    const figure = screen.getByRole("figure", { name: "Blueprint preview" });
    expect(within(figure).getByText("A sample. It fills in as you fetch.").tagName).toBe("FIGCAPTION");
    expect(within(figure).queryByText(PREVIEW_WORDS.caption)).toBeNull();
    cleanup();

    const { container } = render(<BlueprintPreview summary={MODEL} caption={null} />);
    expect(container.querySelector("figcaption")).toBeNull();
  });

  it("draws kinds alone when the summary has no relations", () => {
    const { container } = render(
      <BlueprintPreview summary={{ kinds: [{ name: "Note" }, { name: "Tag" }, { name: "Topic" }], relations: [] }} />,
    );
    expect(Array.from(container.querySelectorAll("[data-kind]"), (kind) => kind.textContent)).toEqual(["Note", "Tag", "Topic"]);
    expect(container.querySelectorAll("path[data-arrow]")).toHaveLength(0);
    expect(screen.queryByRole("list", { name: "Relations" })).toBeNull();
  });

  it("says so when the summary has no kinds", () => {
    const { container } = render(<BlueprintPreview summary={{ kinds: [], relations: [] }} />);
    expect(screen.getByText(PREVIEW_WORDS.empty)).toBeTruthy();
    expect(container.querySelectorAll("[data-kind]")).toHaveLength(0);
    expect(screen.getByText(PREVIEW_WORDS.caption)).toBeTruthy();
  });

  it("draws the same picture whatever order and size the Dataset behind the summary had", () => {
    const node = (id: string, kind: string) => ({ id, kind, fields: { id } });
    const graph: BlueprintGraph = {
      nodes: [node("t", "Team"), node("a", "Person"), node("b", "Person"), node("c", "City")],
      links: [
        { source: "t", target: "a", relation: "contains" },
        { source: "t", target: "b", relation: "contains" },
        { source: "a", target: "c", relation: "lives_in" },
        { source: "a", target: "b", relation: "similar_to" },
      ],
    };
    const hints = {
      relationCharacters: { contains: "containment", lives_in: "dependency", similar_to: "similarity" },
    } as const;
    const bigger: BlueprintGraph = {
      nodes: [node("c2", "City"), node("c3", "City"), node("c4", "City"), ...[...graph.nodes].reverse()],
      links: [...graph.links].reverse(),
    };
    const first = render(<BlueprintPreview summary={summarizeBlueprint(inferBlueprint(graph, hints))} />);
    const markup = first.container.innerHTML;
    expect(Array.from(first.container.querySelectorAll("[data-kind]"), (kind) => kind.textContent)).toEqual([
      "City",
      "Person",
      "Team",
    ]);
    expect(arrowsOf(first.container)).toEqual([
      ["contains", "containment"],
      ["lives_in", "dependency"],
      ["similar_to", "similarity"],
    ]);
    cleanup();
    const second = render(<BlueprintPreview summary={summarizeBlueprint(inferBlueprint(bigger, hints))} />);
    expect(second.container.innerHTML).toBe(markup);
  });

  it("draws the arrows the Mapping panel's map draws for the loaded Dataset", async () => {
    const dataset = await importBike();
    const map = render(<RelationMap view={mappingView(dataset, dataset.fileMapping)} focus={null} onSelect={() => {}} />);
    const loaded = arrowsOf(map.container).map((arrow) => arrow.join("|")).sort();
    cleanup();
    const preview = render(<BlueprintPreview summary={summarizeBlueprint(dataset.blueprint)} />);
    expect(arrowsOf(preview.container).map((arrow) => arrow.join("|")).sort()).toEqual(loaded);
    expect(chipText(preview.container.querySelector('[data-arrow-chip="fold"]'))).toBe("3 within Part");
  });

  it("draws the summary Graphify's ready mapping carries", () => {
    const summary = readyMappingById("graphify")!.summary!;
    const { container } = render(<BlueprintPreview summary={summary} />);
    expect(Array.from(container.querySelectorAll("[data-kind]"), (kind) => kind.textContent)).toEqual([
      "code",
      "concept",
      "document",
      "rationale",
    ]);
    const folds = Array.from(container.querySelectorAll('[data-arrow-chip="fold"]'), chipText);
    expect(folds).toContain("9 within code");
    expect(folds).toContain("3 within concept");
    expect(container.querySelector('path[data-relation="implements"]')?.getAttribute("data-meaning")).toBe("containment");
  });

  it("draws plain coloured shapes with links and no text when labels are off", () => {
    const { container } = render(<BlueprintPreview summary={MODEL} caption={null} labels={false} />);
    const preview = container.querySelector("[data-blueprint-preview]") as HTMLElement;
    expect(preview.textContent).toBe("");
    const kinds = Array.from(preview.querySelectorAll<HTMLElement>("[data-kind]"));
    expect(kinds).toHaveLength(2);
    expect(kinds[0].style.backgroundColor).not.toBe("");
    expect(kinds[1].style.backgroundColor).not.toBe("");
    expect(kinds[0].style.backgroundColor).not.toBe(kinds[1].style.backgroundColor);
    expect(arrowsOf(container)).toEqual([
      ["contains", "containment"],
      ["contains", "containment"],
      ["", "unknown"],
    ]);
    expect(preview.querySelectorAll("[data-arrow-chip]")).toHaveLength(0);
  });
});
