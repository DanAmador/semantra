// @vitest-environment jsdom
import { GRAPHIFY_READY_MAPPING, LEAN_READY_MAPPING } from "@semantra/core";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { EntryUse } from "./EntryUse";
import { LIBRARY_COPY } from "./libraryCopy";
import { libraryConnectorId, type LibraryEntry } from "./libraryEntries";

// Boot-time registration, as main.tsx does it: the readers a file is matched against.
import "@/entities/query/lib/connectors";
import { connectorEntries, type ConnectorEntry } from "@/entities/query/model/connectorEntries";
import { registerConnectPane, type ConnectPaneProps } from "@/features/connectors/connectPanes";
import { GRAPHIFY_SAMPLE } from "@/features/datasets/model/sampleGraphs";
import { JobsPopup } from "@/features/scene/ui/JobsPopup";
import { PHONE_QUERY } from "@/shared/hooks/useIsPhone";
import { browserHost } from "@/shared/host/browserHost";
import { setHost } from "@/shared/host/currentHost";
import { useLocalJobStore } from "@/shared/jobs/useLocalJobStore";

// RTL has no auto-cleanup here.
beforeEach(() => useLocalJobStore.getState().clearAll());
afterEach(cleanup);

/** A Connector that takes a connection, of no real service. */
const CONNECT_ENTRY: ConnectorEntry = {
  id: "acme",
  name: "Acme",
  kind: "official",
  takes: { kind: "connect" },
  working: { by: "fetching", connectorId: "imported" },
};

const libraryEntry = (connector: ConnectorEntry): LibraryEntry => ({
  type: "connector",
  id: libraryConnectorId(connector.id),
  group: "official",
  name: connector.name,
  connector,
  locked: false,
});

describe("EntryUse for a Connector that takes a connection", () => {
  it("draws the pane its Connector registered, handed the entry", () => {
    const Pane = ({ entry }: ConnectPaneProps) => <p data-testid="pane">Connect {entry.name}</p>;
    const takeBack = registerConnectPane("acme", Pane);
    try {
      render(<EntryUse entry={libraryEntry(CONNECT_ENTRY)} />);
      expect(screen.getByTestId("pane").textContent).toBe("Connect Acme");
      expect(screen.queryByText(LIBRARY_COPY.connectMissing)).toBeNull();
    } finally {
      takeBack();
    }
  });

  it("says it cannot be connected here when no pane is registered", () => {
    render(<EntryUse entry={libraryEntry(CONNECT_ENTRY)} />);
    expect(screen.getByText(LIBRARY_COPY.connectMissing)).toBeTruthy();
  });
});

describe("EntryUse for an entry that reads files and has a sample", () => {
  const mappingEntry: LibraryEntry = {
    type: "mapping",
    id: "mapping:graphify",
    group: "mine",
    name: "Graphify",
    ready: GRAPHIFY_READY_MAPPING,
  };

  it("offers the sample in a tab", () => {
    render(<EntryUse entry={mappingEntry} />);
    expect(screen.queryByRole("button", { name: GRAPHIFY_SAMPLE.entryButtonLabel })).not.toBeNull();
  });

  // A host such as Obsidian serves no files: the sample's address leads nowhere there.
  it("offers no sample inside a host, and still takes files", () => {
    const undoHost = setHost({ ...browserHost, kind: "obsidian" });
    try {
      render(<EntryUse entry={mappingEntry} />);
      expect(screen.queryByRole("button", { name: GRAPHIFY_SAMPLE.entryButtonLabel })).toBeNull();
      expect(document.querySelector("[data-entry-drop-zone]")).not.toBeNull();
    } finally {
      undoHost();
    }
  });
});

describe("EntryUse's file picker (086)", () => {
  it("tells a malformed file once, in the jobs popup, and draws no status of its own", async () => {
    const entry: LibraryEntry = { type: "mapping", id: "mapping:graphify", group: "mine", name: "Graphify", ready: GRAPHIFY_READY_MAPPING };
    render(
      <>
        <EntryUse entry={entry} />
        <JobsPopup />
      </>,
    );
    const input = document.querySelector<HTMLInputElement>("[data-entry-file-input]")!;
    fireEvent.change(input, { target: { files: [new File(["{ not json"], "broken.json", { type: "application/json" })] } });

    const popup = await screen.findByRole("status", { name: "Imports" });
    expect(within(popup).getAllByText(/This file is not valid JSON/)).toHaveLength(1);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getAllByText(/This file is not valid JSON/)).toHaveLength(1);
  });
});

describe("EntryUse's drop zone on a phone (094)", () => {
  const entry: LibraryEntry = { type: "mapping", id: "mapping:graphify", group: "mine", name: "Graphify", ready: GRAPHIFY_READY_MAPPING };
  const realMatchMedia = window.matchMedia;
  const asPhone = (phone: boolean) => {
    window.matchMedia = ((query: string) => ({
      matches: phone && query === PHONE_QUERY,
      media: query,
      onchange: null,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      addListener: () => undefined,
      removeListener: () => undefined,
      dispatchEvent: () => false,
    })) as typeof window.matchMedia;
  };
  afterEach(() => {
    window.matchMedia = realMatchMedia;
  });

  it("says Drop the file here on a desktop, and Choose the file on a phone", () => {
    render(<EntryUse entry={entry} />);
    expect(document.querySelector("[data-entry-drop-zone]")!.textContent).toBe("Drop the file here. It is read with Graphify, whatever else fits.");
    cleanup();
    asPhone(true);
    render(<EntryUse entry={entry} />);
    expect(document.querySelector("[data-entry-drop-zone]")!.textContent).toBe("Choose the file. It is read with Graphify, whatever else fits.");
  });

  // The phone's sheet covers the jobs popup (live check, 086): there the entry keeps its own line.
  it("keeps a failed import's line in the entry on a phone", async () => {
    asPhone(true);
    render(<EntryUse entry={entry} />);
    const input = document.querySelector<HTMLInputElement>("[data-entry-file-input]")!;
    fireEvent.change(input, { target: { files: [new File(["{ not json"], "broken.json", { type: "application/json" })] } });
    expect((await screen.findByRole("alert")).textContent).toContain("This file is not valid JSON");
    expect(screen.getAllByText(/This file is not valid JSON/)).toHaveLength(1);
  });
});

describe("EntryUse for the Lean entry, which also opens a proof map from a link (#272)", () => {
  const MATHLIB = "https://storage.example.test/mathlib-proofmap.ndjson.gz";
  const lean = connectorEntries().find((entry) => entry.id === "lean")!;
  afterEach(() => vi.restoreAllMocks());

  it("shows the configured link and fetches nothing until the person presses Open from link", async () => {
    const fetched = vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(null, { status: 404 }));
    render(
      <>
        <EntryUse entry={libraryEntry({ ...lean, fromLink: { url: MATHLIB } })} />
        <JobsPopup />
      </>,
    );
    const field = screen.getByRole("textbox", { name: "Link to a Lean file" }) as HTMLInputElement;
    expect(field.value).toBe(MATHLIB);
    expect(fetched).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: LIBRARY_COPY.openLink }));
    const popup = await screen.findByRole("status", { name: "Imports" });
    expect(await within(popup).findByText(/the server answered 404/)).toBeTruthy();
    expect(fetched.mock.calls.map(([url]) => String(url))).toEqual([MATHLIB]);
    expect(lean.working).toMatchObject({ readyMapping: LEAN_READY_MAPPING });
  });

  it("starts empty when no link is configured, and the button waits for one", () => {
    render(<EntryUse entry={libraryEntry(lean)} />);
    expect((screen.getByRole("textbox", { name: "Link to a Lean file" }) as HTMLInputElement).value).toBe("");
    expect((screen.getByRole("button", { name: LIBRARY_COPY.openLink }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("offers no link to an entry that has none", () => {
    render(<EntryUse entry={{ type: "mapping", id: "mapping:graphify", group: "mine", name: "Graphify", ready: GRAPHIFY_READY_MAPPING }} />);
    expect(document.querySelector("[data-entry-link]")).toBeNull();
  });
});
