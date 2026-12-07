// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const sync = vi.hoisted(() => ({ bringInVault: vi.fn() }));
vi.mock("@/features/obsidian-connector/vaultSync", () => sync);

import { AddDataCard } from "./AddDataCard";

// Boot-time registration, as main.tsx does it: the readers a file is matched against.
import "@/entities/query/lib/connectors";
import { PHONE_QUERY } from "@/shared/hooks/useIsPhone";

const HANDLE = { kind: "directory", name: "wiki" } as unknown as FileSystemDirectoryHandle;

beforeEach(() => {
  sync.bringInVault.mockReset();
});
afterEach(cleanup);

describe("AddDataCard with a folder", () => {
  it("brings a folder let go anywhere on the page in as a vault", async () => {
    sync.bringInVault.mockResolvedValue({ kind: "done" });
    render(
      <MemoryRouter>
        <AddDataCard />
      </MemoryRouter>,
    );
    const event = new Event("drop", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "dataTransfer", {
      value: {
        types: ["Files"],
        files: [],
        items: [{ kind: "file", getAsFile: () => null, getAsFileSystemHandle: () => Promise.resolve(HANDLE) }],
      },
    });
    window.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    await waitFor(() => expect(sync.bringInVault).toHaveBeenCalledWith({ handle: HANDLE }, { onProgress: expect.any(Function) }));
    await waitFor(() => expect(screen.queryByRole("status")).toBeNull());
  });
});

describe("AddDataCard's own status", () => {
  // The Scene, and with it the jobs popup, is parked out of sight behind a Workspace page, so this card
  // is the one place a failed import is told here (ticket 086): it keeps its inline status.
  it("keeps telling a failed import inline, since no jobs popup is on screen behind the page", async () => {
    const { container } = render(
      <MemoryRouter>
        <AddDataCard />
      </MemoryRouter>,
    );
    const input = container.querySelector<HTMLInputElement>("[data-graph-file-input]")!;
    fireEvent.change(input, { target: { files: [new File(["{ not json"], "broken.json", { type: "application/json" })] } });
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("This file is not valid JSON");
    expect(screen.getAllByText(/This file is not valid JSON/)).toHaveLength(1);
  });
});

describe("AddDataCard's words (094)", () => {
  const realMatchMedia = window.matchMedia;
  const asPhone = () => {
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
  };
  afterEach(() => {
    window.matchMedia = realMatchMedia;
  });
  const words = (container: HTMLElement) => container.querySelector("[data-add-data] p")!.textContent;

  it("names the drop on a desktop and the Import button on a phone", () => {
    const desktop = render(<MemoryRouter><AddDataCard /></MemoryRouter>).container;
    expect(words(desktop)).toMatch(/^Add data\. Drop files here, or anywhere on the Scene\./);
    cleanup();
    asPhone();
    const phone = render(<MemoryRouter><AddDataCard /></MemoryRouter>).container;
    expect(words(phone)).toBe(
      "Add data. Pick a file with the Import button. The Connector or mapping that fits reads it, and the new Dataset joins this list.",
    );
  });
});
