import { matchPath } from "react-router-dom";
import { describe, expect, it } from "vitest";

import { datasetPageHref, datasetPagePart, datasetPageTable } from "./datasetPage";

import { recordsPageHref } from "@/features/datasets/records/recordsPage";
import { ROUTES } from "@/shared/config/routes";

/** What the page reads back from an address: the id and part its route gives, and the table in its query. */
const readBack = (href: string) => {
  const url = new URL(href, "https://semantra.test");
  // As the router matches a location: each segment decoded, a slash inside one kept apart.
  const decoded = url.pathname
    .split("/")
    .map((segment) => decodeURIComponent(segment).replace(/\//g, "%2F"))
    .join("/");
  const match = matchPath(ROUTES.datasetPage, decoded);
  return {
    id: match?.params.id,
    part: datasetPagePart(match?.params.part),
    table: datasetPageTable(url.searchParams),
    search: url.searchParams.get("q"),
  };
};

// #205: every way to a Dataset's page asks here, and the page reads the same address back.
describe("a Dataset page's address", () => {
  it("puts Records at the bare address, and Files and Mapping after it", () => {
    expect(datasetPageHref("engine", { part: "records" })).toBe("/workspace/datasets/engine");
    expect(datasetPageHref("engine", { part: "files" })).toBe("/workspace/datasets/engine/files");
    expect(datasetPageHref("engine", { part: "mapping" })).toBe("/workspace/datasets/engine/mapping");
  });

  it("names one kind's or one relation's table in its query", () => {
    expect(datasetPageHref("engine", { part: "records", table: { type: "kind", key: "Part group" } })).toBe(
      "/workspace/datasets/engine?kind=Part%20group",
    );
    expect(datasetPageHref("engine", { part: "records", table: { type: "relation", key: "contains" } })).toBe(
      "/workspace/datasets/engine?relation=contains",
    );
  });

  it("reads back each part, table and search it wrote, whatever the id and the key hold", () => {
    const id = "imported:a/b c?#";
    for (const table of [
      { type: "kind", key: "Part group" },
      { type: "relation", key: "a&b=c #1" },
      { type: "kind", key: "" },
    ] as const) {
      expect(readBack(datasetPageHref(id, { part: "records", table }))).toEqual({ id, part: "records", table, search: null });
      expect(readBack(recordsPageHref(id, table, " bolt & nut "))).toEqual({ id, part: "records", table, search: "bolt & nut" });
    }
    expect(readBack(datasetPageHref(id, { part: "files" }))).toEqual({ id, part: "files", table: null, search: null });
    expect(readBack(datasetPageHref(id, { part: "mapping" }))).toEqual({ id, part: "mapping", table: null, search: null });
  });

  it("takes records written out as Records, and names no part for a word that is none", () => {
    expect(datasetPagePart(undefined)).toBe("records");
    expect(datasetPagePart("records")).toBe("records");
    expect(datasetPagePart("shape")).toBeNull();
    expect(datasetPagePart("FILES")).toBeNull();
  });

  it("asks for no table when the query names none, and a kind before a relation", () => {
    expect(datasetPageTable(new URLSearchParams("q=bolt"))).toBeNull();
    expect(datasetPageTable(new URLSearchParams("relation=contains&kind=Part"))).toEqual({ type: "kind", key: "Part" });
  });
});
