// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const rows = vi.hoisted(() => vi.fn());
vi.mock("./PanelRow", async (importOriginal) => {
  const { PanelRow } = await importOriginal<typeof import("./PanelRow")>();
  return {
    PanelRow: (props: Parameters<typeof PanelRow>[0]) => {
      rows(props.label, props.density);
      return <PanelRow {...props} />;
    },
  };
});
// Their bodies pull the whole app; only the sheet's own chrome is under test.
vi.mock("./PanelContent", () => ({ PanelContent: () => null }));

import { openPanel } from "./panelCommands";
import { PanelList } from "./PanelList";
import { panelById } from "./panelRegistry";
import { PhonePanelSheet } from "./phone/PhonePanelSheet";
import { usePhoneSheetStore } from "./phone/phoneSheetStore";

import { useDevModeStore } from "@/shared/config/devMode";

const initialSheet = usePhoneSheetStore.getState();
const renderedAt = (density: string) =>
  [...new Set(rows.mock.calls.filter((call) => call[1] === density).map((call) => call[0]))];

/** Name, tick, disabled state and description of each row, as a screen reader gets them. */
const read = (list: HTMLElement) =>
  within(list)
    .getAllByRole("checkbox")
    .map((row) => ({
      label: within(row).getByText((_, node) => node === row.lastElementChild).firstChild?.textContent,
      checked: row.getAttribute("aria-checked"),
      disabled: (row as HTMLButtonElement).disabled,
      description: document.getElementById(row.getAttribute("aria-describedby") ?? "")?.textContent ?? "",
    }));

describe("Panel pickers", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    useDevModeStore.setState({ devMode: false });
    usePhoneSheetStore.setState(initialSheet, true);
  });
  afterEach(() => {
    cleanup();
    rows.mockClear();
    vi.unstubAllGlobals();
    usePhoneSheetStore.setState(initialSheet, true);
  });

  it("the corner's list and the phone's render the same PanelRow, reading the same", () => {
    usePhoneSheetStore.getState().setMounted(true);
    render(<PanelList label="Panels" density="compact" />);
    const corner = read(screen.getByRole("list", { name: "Panels" }));
    cleanup();

    render(<PhonePanelSheet />);
    act(() => openPanel("timeline"));
    fireEvent.click(screen.getByRole("button", { name: "Panels" }));
    const phone = read(screen.getByRole("list", { name: "Panels to open" }));

    const labels = corner.map((row) => row.label);
    expect(labels).toContain("Physics");
    expect(renderedAt("compact")).toEqual(labels);
    expect(renderedAt("touch")).toEqual(labels);
    // The same rows but for the one opened in between.
    expect(phone).toEqual(corner.map((row) => (row.label === "Timeline" ? { ...row, checked: "true" } : row)));
  });

  it("names a row by its label alone, with the description as its hint", () => {
    render(<PanelList label="Panels" density="compact" />);
    const row = screen.getByRole("checkbox", { name: "Physics", checked: false });
    const description = panelById("physics")!.description!;
    expect(screen.getByRole("checkbox", { name: "Physics", description })).toBe(row);
    expect(row.title).toBe(description);
  });
});
