// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Boot-time registration, as main.tsx does it.
import "@/entities/query/lib/connectors";

import { importBike, importGraphify, resetImports } from "./__fixtures__/importedDatasets";
import { mappingView } from "./mappingView";
import { chipMaxWidth, chipSpot, RelationMap } from "./RelationMap";

beforeEach(resetImports);
afterEach(cleanup);

const bikeView = async () => {
  const dataset = await importBike();
  return mappingView(dataset, dataset.fileMapping);
};

describe("RelationMap", () => {
  it("draws a circle per kind and an arrow per relation, each a button with its name and count", async () => {
    const view = await bikeView();
    render(<RelationMap view={view} focus={null} onSelect={() => {}} />);
    expect(screen.getByRole("button", { name: "Part, 6" }).tagName).toBe("BUTTON");
    expect(screen.getByRole("button", { name: "Part group, 4" })).toBeTruthy();
    const contains = view.relations.find((relation) => relation.key === "contains")!;
    const first = contains.pairs[0]!;
    expect(screen.getAllByRole("button", { name: `contains, ${first.count} links` }).length).toBeGreaterThan(0);
  });

  it("folds Part's three contact relations to itself into one loop", async () => {
    const view = await bikeView();
    render(<RelationMap view={view} focus={null} onSelect={() => {}} />);
    const fold = document.querySelector('[data-arrow-chip="fold"]');
    expect(fold?.textContent).toBe("3 within Part");
    for (const relation of ["interference", "physical_contact", "clearance"]) {
      expect(document.querySelector(`[data-arrow-chip="${relation}"]`)).toBeNull();
    }
  });

  it("keeps the loop's chip inside the map, though the loop reaches out past its left edge", async () => {
    const view = await bikeView();
    render(<RelationMap view={view} focus={null} onSelect={() => {}} />);
    const fold = document.querySelector<HTMLElement>('[data-arrow-chip="fold"]')!;
    // 10 px mono letters are 6 px wide; the chip adds 14 px of padding and border.
    const half = (fold.textContent!.length * 6 + 14) / 2;
    expect(parseFloat(fold.style.left) - half).toBeGreaterThanOrEqual(0);
  });

  it("cuts a chip wider than the map to it, in its middle, with an ellipsis", async () => {
    // 70 letters run to some 440 px: more than the map's 320.
    const long = "x".repeat(70);
    expect(chipMaxWidth(320)).toBe(316);
    expect(chipSpot({ x: 20, y: 95 }, long, 320).x).toBe(160);
    // One that fits is only moved in from the edge.
    expect(chipSpot({ x: 20, y: 95 }, "contains", 320).x).toBeGreaterThan(20);
    expect(chipSpot({ x: 20, y: 95 }, "contains", 320).x).toBeLessThan(160);
    const view = await bikeView();
    render(<RelationMap view={view} focus={null} onSelect={() => {}} />);
    const fold = document.querySelector<HTMLElement>('[data-arrow-chip="fold"]')!;
    expect(fold.style.maxWidth).toBe("316px");
    expect(fold.className).toContain("truncate");
  });

  it("styles each arrow by its meaning", async () => {
    const view = await bikeView();
    const { container } = render(<RelationMap view={view} focus={null} onSelect={() => {}} />);
    const meaningOf = (relation: string) =>
      container.querySelector(`path[data-relation="${relation}"]`)?.getAttribute("data-meaning");
    expect(meaningOf("contains")).toBe("containment");
    // The fold of the contacts, which all mean links.
    expect(meaningOf("")).toBe("unknown");
  });

  it("folds more than two relations inside one kind into one loop", async () => {
    const dataset = await importGraphify();
    const view = mappingView(dataset, dataset.fileMapping);
    render(<RelationMap view={view} focus={null} onSelect={() => {}} />);
    const folds = document.querySelectorAll('[data-arrow-chip="fold"]');
    expect(folds.length).toBeGreaterThan(0);
    expect(Array.from(folds, (fold) => fold.textContent).some((text) => /^\d+ within code$/.test(text ?? ""))).toBe(true);
  });

  it("selects a kind or a relation on click, and lights the selected one", async () => {
    const view = await bikeView();
    const onSelect = vi.fn();
    const { rerender, container } = render(<RelationMap view={view} focus={null} onSelect={onSelect} />);
    const part = screen.getByRole("button", { name: "Part, 6" });
    part.focus();
    expect(document.activeElement).toBe(part);
    fireEvent.click(part);
    expect(onSelect).toHaveBeenLastCalledWith({ type: "kind", key: "Part" });
    fireEvent.click(document.querySelector('[data-arrow-chip="contains"]')!);
    expect(onSelect).toHaveBeenLastCalledWith({ type: "relation", key: "contains" });
    // A fold stands for its kind's own relations.
    fireEvent.click(document.querySelector('[data-arrow-chip="fold"]')!);
    expect(onSelect).toHaveBeenLastCalledWith({ type: "kind", key: "Part" });

    rerender(<RelationMap view={view} focus={{ type: "relation", key: "contains" }} onSelect={onSelect} />);
    expect(container.querySelector('path[data-relation="contains"]')?.getAttribute("data-state")).toBe("selected");
    expect(document.querySelector('[data-arrow-chip="contains"]')?.getAttribute("aria-pressed")).toBe("true");
    // A relation folded into a loop lights the loop.
    rerender(<RelationMap view={view} focus={{ type: "relation", key: "interference" }} onSelect={onSelect} />);
    expect(container.querySelector('path[data-relation=""]')?.getAttribute("data-state")).toBe("selected");
  });

  it("quiets the arrows that don't touch the selected kind", async () => {
    const dataset = await importBike();
    const view = mappingView(dataset, dataset.fileMapping);
    const { container } = render(<RelationMap view={view} focus={{ type: "kind", key: "Part group" }} onSelect={() => {}} />);
    const stateOf = (relation: string) =>
      container.querySelector(`path[data-relation="${relation}"]`)?.getAttribute("data-state");
    expect(stateOf("contains")).toBe("plain");
    // Part's loop does not touch Part group.
    expect(stateOf("")).toBe("quiet");
    expect(screen.getByRole("button", { name: "Part group, 4" }).getAttribute("aria-pressed")).toBe("true");
  });
});
