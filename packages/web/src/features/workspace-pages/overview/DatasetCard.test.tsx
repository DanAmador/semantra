// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it } from "vitest";

import { DatasetCard } from "./DatasetCard";
import type { DatasetCardModel } from "./overviewModel";

/** An imported Dataset's card, as the view model gives it. */
const ENGINE: DatasetCardModel = {
  sourceId: "engine",
  name: "Engine",
  tone: "#b07c38",
  type: "Imported",
  readBy: { how: "connector", by: "reading", name: "Acme Bench", kind: "private" },
  files: [
    { name: "engine_graph.json", bytes: 9_216_331 },
    { name: "engine_metadata.json", bytes: 149_012 },
  ],
  hidden: false,
  bundledSample: false,
  counts: { nodes: 71, links: 174, kinds: 2, relations: 1 },
  capabilities: ["load", "search", "expand", "path", "match"],
  tools: [{ name: "Bench review", says: "Goes over the bench." }],
  row: {
    sourceId: "engine",
    name: "Engine",
    type: "Imported",
    tone: "#b07c38",
    nodeCount: 71,
    linkCount: 174,
    loadQueryId: null,
    loadEnabled: true,
    datasetId: "engine",
  },
  blueprint: {
    title: "Engine",
    kinds: [
      { key: "Part", name: "Part", count: 59 },
      { key: "Part group", name: "Part group", count: 12 },
    ],
    relations: [
      {
        key: "contains",
        name: "contains",
        meaning: "containment",
        parentEnd: "source",
        pairs: [{ from: "Part group", to: "Part", count: 59 }],
      },
    ],
  },
};

const LIVE: DatasetCardModel = {
  ...ENGINE,
  sourceId: "wd",
  name: "Wikidata",
  type: "Live",
  readBy: { how: "connector", by: "fetching", name: "Wikidata", kind: "official" },
  files: [],
  counts: { nodes: 1, links: 0, kinds: 1, relations: 0 },
  capabilities: ["search", "path", "semantic"],
  tools: [],
  blueprint: { title: "Wikidata", kinds: [{ key: "human", name: "human", count: 1 }], relations: [] },
};

const renderCard = (dataset: DatasetCardModel) =>
  render(
    <MemoryRouter>
      <DatasetCard dataset={dataset} />
    </MemoryRouter>,
  );

const readBy = (container: HTMLElement) => container.querySelector("[data-read-by]")?.textContent;

afterEach(cleanup);

describe("DatasetCard (#204)", () => {
  it("names a private Connector with the Private badge, and an official one with Official", () => {
    expect(readBy(renderCard(ENGINE).container)).toBe("Read withAcme BenchPrivate");
    cleanup();
    expect(readBy(renderCard(LIVE).container)).toBe("Fetched byWikidataOfficial");
  });

  it("says files were read with one of Your mappings, with no badge, or with an inferred one", () => {
    expect(readBy(renderCard({ ...ENGINE, readBy: { how: "your-mapping", name: "Workshop export" } }).container)).toBe(
      "Read with your mappingWorkshop export",
    );
    cleanup();
    expect(readBy(renderCard({ ...ENGINE, readBy: { how: "inferred" } }).container)).toBe(
      "Read with a mapping inferred from its files",
    );
    cleanup();
    expect(readBy(renderCard({ ...ENGINE, readBy: null }).container)).toBeUndefined();
  });

  it("names each file on a chip with its size as dropped, marks a bundled sample, and says a fetched Dataset has no files", () => {
    renderCard({ ...ENGINE, bundledSample: true });
    expect(within(screen.getByRole("list", { name: "Files" })).getAllByRole("listitem").map((item) => item.textContent)).toEqual([
      "engine_graph.json8.8 MB",
      "engine_metadata.json146 KB",
    ]);
    expect(screen.getByText("Bundled sample")).toBeTruthy();
    cleanup();

    // A file whose size nothing noted, or whose size is no size, shows its name alone.
    renderCard({
      ...ENGINE,
      files: [
        { name: "engine_graph.json", bytes: undefined },
        { name: "engine_metadata.json", bytes: Number.NaN },
      ],
    });
    expect(within(screen.getByRole("list", { name: "Files" })).getAllByRole("listitem").map((item) => item.textContent)).toEqual([
      "engine_graph.json",
      "engine_metadata.json",
    ]);
    cleanup();

    renderCard(LIVE);
    expect(screen.getByText("No files. It is fetched.")).toBeTruthy();
    expect(screen.queryByRole("list", { name: "Files" })).toBeNull();
    expect(screen.queryByText("Bundled sample")).toBeNull();
  });

  it("writes the counts as whole words, singular and plural, and its Capabilities in the library's words", () => {
    const { container } = renderCard(LIVE);
    expect(container.querySelector("[data-counts]")?.textContent).toBe("1 node · 0 links · 1 kind · 0 relations · so far");
    expect(within(screen.getByRole("list", { name: "What it can do" })).getAllByRole("listitem").map((item) => item.textContent)).toEqual([
      "Search",
      "Path",
      "Similar",
    ]);
  });

  it("shows a Tool the Connector that read it adds, as a chip of its own after the Capabilities", () => {
    renderCard(ENGINE);
    expect(
      within(screen.getByRole("list", { name: "What it can do" })).getAllByRole("listitem").map((item) => item.textContent?.trim()),
    ).toEqual(["Load", "Search", "Expand", "Path", "Match", "Bench review"]);
  });

  it("says Live in every place at once for a Dataset a Connector fetches, through the server or in the browser", () => {
    // Fetched through the server: the same card as one fetched in the browser.
    const corpus: DatasetCardModel = {
      ...LIVE,
      sourceId: "archive-1",
      name: "Corpus",
      readBy: { how: "connector", by: "fetching", name: "Archive", kind: "official" },
      counts: { nodes: 12, links: 20, kinds: 1, relations: 0 },
    };
    const { container } = renderCard(corpus);
    const card = screen.getByRole("group", { name: "Corpus" });
    expect(container.querySelector("[data-type-tag]")?.textContent).toBe("Live");
    expect(within(card).queryByText("Imported")).toBeNull();
    expect(within(card).getByRole("figure", { name: "Blueprint of Corpus, so far" })).toBeTruthy();
    expect(within(card).getByText("Blueprint, so far")).toBeTruthy();
    expect(readBy(container)).toBe("Fetched byArchiveOfficial");
    expect(within(card).getByText("No files. It is fetched.")).toBeTruthy();
    expect(container.querySelector("[data-counts]")?.textContent).toBe("12 nodes · 20 links · 1 kind · 0 relations · so far");
  });

  it("says Imported in every place at once for a Dataset read from files", () => {
    const { container } = renderCard(ENGINE);
    const card = screen.getByRole("group", { name: "Engine" });
    expect(container.querySelector("[data-type-tag]")?.textContent).toBe("Imported");
    expect(within(card).getByRole("figure", { name: "Blueprint of Engine" })).toBeTruthy();
    expect(within(card).queryByText("Blueprint, so far")).toBeNull();
    expect(within(card).queryByText("No files. It is fetched.")).toBeNull();
    expect(container.querySelector("[data-counts]")?.textContent).toBe("71 nodes · 174 links · 2 kinds · 1 relation");
  });

  it("says a hidden Dataset is hidden, and that its counts are not in the Scene", () => {
    const { container } = renderCard({ ...ENGINE, hidden: true });
    const tag = container.querySelector<HTMLElement>("[data-hidden-tag]")!;
    expect(tag.textContent).toContain("Hidden");
    expect(tag.getAttribute("title")).toBe("Hidden in the Scene. Show it with its eye in the Datasets Panel.");
    expect(container.querySelector("[data-counts]")?.textContent).toBe(
      "71 nodes · 174 links · 2 kinds · 1 relation · none in the Scene",
    );
    cleanup();
    expect(renderCard(ENGINE).container.querySelector("[data-hidden-tag]")).toBeNull();
  });

  it("draws the Blueprint to look at: kinds with their counts and relations said from the parent, and no button", () => {
    renderCard(ENGINE);
    const face = screen.getByRole("figure", { name: "Blueprint of Engine" });
    expect(within(within(face).getByRole("list", { name: "Kinds" })).getAllByRole("listitem").map((item) => item.textContent)).toEqual([
      "59Part, 59Part",
      "12Part group, 12Part group",
    ]);
    expect(within(face).getByRole("list", { name: "Relations" }).textContent).toBe("contains · 59: Part group contains Part");
    expect(within(face).queryAllByRole("button")).toHaveLength(0);
  });

  it("leads to its Dataset's page from its name, its parts, and each kind and relation on its Blueprint (#205)", () => {
    renderCard(ENGINE);
    const card = screen.getByRole("group", { name: "Engine" });
    expect(["Records", "Files", "Mapping"].map((name) => within(card).getByRole("link", { name }).getAttribute("href"))).toEqual([
      "/workspace/datasets/engine",
      "/workspace/datasets/engine/files",
      "/workspace/datasets/engine/mapping",
    ]);
    expect(within(card).getByRole("link", { name: "Engine" }).getAttribute("href")).toBe("/workspace/datasets/engine");
    // A kind on its Blueprint opens its nodes, a relation its links.
    const face = within(card).getByRole("figure", { name: "Blueprint of Engine" });
    expect(within(face).getByRole("link", { name: /Part, 59/ }).getAttribute("href")).toBe("/workspace/datasets/engine?kind=Part");
    expect(within(face).getByRole("link", { name: /Part group, 12/ }).getAttribute("href")).toBe(
      "/workspace/datasets/engine?kind=Part%20group",
    );
    expect(within(face).getByRole("link", { name: /contains · 59/ }).getAttribute("href")).toBe(
      "/workspace/datasets/engine?relation=contains",
    );
    cleanup();

    // A Dataset that is fetched has no Files part.
    renderCard(LIVE);
    expect(screen.queryByRole("link", { name: "Files" })).toBeNull();
    expect(screen.getByRole("link", { name: "Shape so far" }).getAttribute("href")).toBe("/workspace/datasets/wd/mapping");
  });
});
