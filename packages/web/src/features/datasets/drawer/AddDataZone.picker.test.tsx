// @vitest-environment jsdom
import { cleanup, fireEvent, render as renderBare, screen, within } from "@testing-library/react";
import type { ReactElement } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { AddDataZone } from "./AddDataZone";

// Boot-time registration, as main.tsx does it: the readers a file is matched against.
import "@/entities/query/lib/connectors";
import { useImportedDatasetStore } from "@/entities/query/lib/importedConnector/datasetStore";
import { JobsPopup } from "@/features/scene/ui/JobsPopup";
import { PHONE_QUERY } from "@/shared/hooks/useIsPhone";
import { useLocalJobStore } from "@/shared/jobs/useLocalJobStore";

const render = (ui: ReactElement) => renderBare(ui, { wrapper: MemoryRouter });

beforeEach(() => {
  useLocalJobStore.getState().clearAll();
  useImportedDatasetStore.getState().clear();
});
const realMatchMedia = window.matchMedia;
afterEach(() => {
  cleanup();
  window.matchMedia = realMatchMedia;
});

describe("AddDataZone's file picker (086)", () => {
  it("tells a malformed file once, in the jobs popup, and draws no status of its own", async () => {
    const { container } = render(
      <>
        <AddDataZone />
        <JobsPopup />
      </>,
    );
    const input = container.querySelector<HTMLInputElement>("[data-graph-file-input]")!;
    fireEvent.change(input, { target: { files: [new File(["{ not json"], "broken.json", { type: "application/json" })] } });

    const popup = await screen.findByRole("status", { name: "Imports" });
    expect(within(popup).getAllByText(/This file is not valid JSON/)).toHaveLength(1);
    expect(popup.textContent).toContain('"broken.json"');
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getAllByText(/This file is not valid JSON/)).toHaveLength(1);
  });

  // The phone's Datasets sheet covers the jobs popup (live check, 086): there the foot keeps its own line.
  it("keeps the line in the foot on a phone, whose sheet covers the jobs popup", async () => {
    window.matchMedia = ((query: string) => ({
      matches: query === PHONE_QUERY,
      media: query,
      onchange: null,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      addListener: () => undefined,
      removeListener: () => undefined,
      dispatchEvent: () => false,
    })) as typeof window.matchMedia;
    const { container } = render(<AddDataZone />);
    const input = container.querySelector<HTMLInputElement>("[data-graph-file-input]")!;
    fireEvent.change(input, { target: { files: [new File(["{ not json"], "broken.json", { type: "application/json" })] } });
    expect((await screen.findByRole("alert")).textContent).toContain("This file is not valid JSON");
    expect(screen.getAllByText(/This file is not valid JSON/)).toHaveLength(1);
  });
});
