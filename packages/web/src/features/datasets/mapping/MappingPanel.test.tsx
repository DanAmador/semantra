// @vitest-environment jsdom
import { inferMapping, type Mapping } from "@semantra/core";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Boot-time registration, as main.tsx does it.
import "@/entities/query/lib/connectors";

import { importBike, resetImports } from "./__fixtures__/importedDatasets";
import { MappingPanel } from "./MappingPanel";

import { rereadImportedDataset } from "@/features/datasets/model/rereadDataset";

vi.mock("@/features/datasets/model/rereadDataset", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/features/datasets/model/rereadDataset")>();
  return { ...actual, rereadImportedDataset: vi.fn(actual.rereadImportedDataset) };
});

const reread = vi.mocked(rereadImportedDataset);

beforeEach(() => {
  resetImports();
  reread.mockClear();
});
afterEach(cleanup);

const lastMapping = (): Mapping => reread.mock.calls.at(-1)![1].mapping!;

const chip = (slot: string) => {
  const found = document.querySelector<HTMLElement>(`[data-chip="${slot}"]`);
  if (!found) throw new Error(`no chip ${slot}`);
  return found;
};

describe("MappingPanel", () => {
  it("says how the files were read, and the first kind's three sentences from the real read", async () => {
    const dataset = await importBike();
    render(<MappingPanel datasetId={dataset.id} />);
    const panel = document.querySelector('[data-mapping-panel="drawer"]')!;
    expect(panel.textContent).toContain("How 2 files were read");
    expect(panel.textContent).toContain("6 Part come from");
    expect(panel.textContent).toContain("Each is called by its name, cut at ^, and sits at its center.");
    expect(panel.textContent).toContain("Group them by assembly");
    expect(panel.textContent).not.toContain("—");
  });

  it("re-reads the files when a meaning is picked, and marks the chip changed", async () => {
    const dataset = await importBike();
    render(<MappingPanel datasetId={dataset.id} />);
    fireEvent.click(chip("meaning|interference"));
    fireEvent.click(await screen.findByRole("menuitemradio", { name: /is like/ }));
    expect(reread).toHaveBeenCalledTimes(1);
    expect(reread.mock.calls[0]![0]).toBe(dataset.id);
    expect(lastMapping().readings.relations).toContainEqual({ relation: "interference", meaning: "similarity" });
    await waitFor(() => expect(chip("meaning|interference").getAttribute("data-changed")).toBe("true"));
    expect(chip("meaning|interference").textContent).toBe("is like");
  });

  it("finishes reading under StrictMode, which mounts it twice", async () => {
    const dataset = await importBike();
    render(
      <StrictMode>
        <MappingPanel datasetId={dataset.id} />
      </StrictMode>,
    );
    fireEvent.click(chip("meaning|interference"));
    fireEvent.click(await screen.findByRole("menuitemradio", { name: /is like/ }));
    await waitFor(() => expect(chip("meaning|interference").getAttribute("data-changed")).toBe("true"));
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe(""));
    expect(screen.getByRole("button", { name: "Reset" }).hasAttribute("disabled")).toBe(false);
  });

  it("renames a kind from its chip, in an inline field", async () => {
    const dataset = await importBike();
    render(<MappingPanel datasetId={dataset.id} />);
    fireEvent.click(chip("rename|Part"));
    const field = await screen.findByRole("textbox", { name: "New name" });
    fireEvent.change(field, { target: { value: "Component" } });
    fireEvent.submit(field.closest("form")!);
    expect(lastMapping().readings.kinds).toContainEqual({ kind: "Part", rename: "Component", roles: {} });
    await waitFor(() => expect(chip("rename|Part").textContent).toBe("Component"));
  });

  it("resets to the Mapping the files suggest", async () => {
    const dataset = await importBike();
    render(<MappingPanel datasetId={dataset.id} />);
    expect(screen.queryByRole("button", { name: "Reset" })).toBeNull();
    fireEvent.click(chip("meaning|interference"));
    fireEvent.click(await screen.findByRole("menuitemradio", { name: /is like/ }));
    const reset = await screen.findByRole("button", { name: "Reset" });
    await waitFor(() => expect(reset.hasAttribute("disabled")).toBe(false));
    fireEvent.click(reset);
    expect(lastMapping()).toEqual(inferMapping(dataset.files));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Reset" })).toBeNull());
  });

  it("changes a field's role from the All fields table", async () => {
    const dataset = await importBike();
    render(<MappingPanel datasetId={dataset.id} />);
    const select = screen.getByRole("combobox", { name: "Role of fastener_predicted_label" });
    await act(async () => {
      fireEvent.change(select, { target: { value: "group" } });
    });
    expect(lastMapping().readings.kinds.find((kind) => kind.kind === "Part")?.roles).toMatchObject({
      fastener_predicted_label: "group",
    });
  });

  it("selects together: a kind on the map opens its sentences, and its heading lights its circle", async () => {
    const dataset = await importBike();
    render(<MappingPanel datasetId={dataset.id} />);
    fireEvent.click(screen.getByRole("button", { name: "Part group, 4" }));
    const group = document.querySelector<HTMLElement>('li[data-kind="Part group"]')!;
    expect(within(group).getByRole("button", { expanded: true })).toBeTruthy();
    expect(group.textContent).toContain("4 Part group come from");

    const part = document.querySelector<HTMLElement>('li[data-kind="Part"]')!;
    fireEvent.click(within(part).getByRole("button", { expanded: false }));
    expect(screen.getByRole("button", { name: "Part, 6" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("lights a relation's sentence when its arrow is selected", async () => {
    const dataset = await importBike();
    render(<MappingPanel datasetId={dataset.id} />);
    fireEvent.click(document.querySelector<HTMLElement>('[data-arrow-chip="contains"]')!);
    expect(document.querySelector('li[data-relation="contains"]')?.getAttribute("data-selected")).toBe("true");
  });

  it("shows only the focused relation's sentence in the dock", async () => {
    const dataset = await importBike();
    render(<MappingPanel datasetId={dataset.id} variant="dock" focus={{ type: "relation", key: "interference" }} />);
    const dock = document.querySelector('[data-mapping-panel="dock"]')!;
    expect(dock.textContent).toContain("interference:");
    expect(dock.textContent).not.toContain("come from");
    expect(screen.queryByRole("group", { name: "Relation map" })).toBeNull();
  });
});
