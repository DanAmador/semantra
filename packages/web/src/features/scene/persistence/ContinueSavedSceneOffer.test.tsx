// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("sonner", () => ({
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), warning: vi.fn(), loading: vi.fn() }),
}));

import { ContinueSavedSceneOffer } from "./ContinueSavedSceneOffer";
import { useSavedSceneOfferStore } from "./savedSceneOffer";
import { captureSavedSceneAtBoot, STATIC_WORKSPACE_KEY } from "./staticWorkspacePersistence";

import { useGraphStore } from "@/entities/brain/store";
// Boot-time registration, as main.tsx does it.
import "@/entities/query/lib/connectors";
import { importedConnector } from "@/entities/query/lib/importedConnector";
import { useImportedDatasetStore } from "@/entities/query/lib/importedConnector/datasetStore";
import type { NamedQuery } from "@/entities/query/model/namedQuery";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import type { WorkspaceDocV1 } from "@/entities/workspace/workspaceDoc";
import { queryClient } from "@/shared/api/queryClient";
import { useSessionQueryActivityStore } from "@/shared/store/sessionQueryActivityStore";

// `__dirname`, not `import.meta.url`: under jsdom the module URL is an http URL.
const SAMPLE_TEXT = readFileSync(
  resolve(__dirname, "../../../../public/samples/obsidian-library-linker.graph.json"),
  "utf8",
);

const remoteQuery = (id: string, sourceId: string, sourceName: string, origin: "user" | "system"): NamedQuery => ({
  id,
  handle: id.replace(/[^a-z0-9]/gi, "").toLowerCase(),
  label: `Load ${sourceName}`,
  origin,
  enabled: true,
  producer: {
    kind: "remote",
    plan: { kind: "remote", connectorId: importedConnector.id, sourceId, sourceName, operation: { kind: "load" } },
  },
});

/** A previous session's saved scene: the sample file plus the given queries. */
const saveScene = (queries: (source: { sourceId: string; sourceName: string }) => NamedQuery[]) => {
  const source = importedConnector.fileImport.importFile({
    name: "obsidian-library-linker.graph.json",
    text: SAMPLE_TEXT,
  });
  const doc: WorkspaceDocV1 = {
    version: 1,
    sources: [{ sourceId: source.sourceId, connectorId: importedConnector.id, displayName: source.sourceName, ref: { sourceId: source.sourceId } }],
    namedQueries: queries(source),
  };
  localStorage.setItem(STATIC_WORKSPACE_KEY, JSON.stringify(doc));
  return source;
};

beforeEach(() => {
  localStorage.clear();
  useNamedQueryStore.getState().clear();
  useSceneDataSourceStore.getState().clearAll();
  useGraphStore.getState().resetScene();
  useImportedDatasetStore.getState().clear();
  useSessionQueryActivityStore.setState({ hasRunQuery: false });
  useSavedSceneOfferStore.getState().dismiss();
  queryClient.clear();
});

afterEach(cleanup);

describe("Continue where you left off (#61, reload)", () => {
  it("a fresh visitor with nothing saved sees no offer", () => {
    captureSavedSceneAtBoot();
    const { container } = render(<ContinueSavedSceneOffer />);
    expect(container.textContent).toBe("");
  });

  it("is not offered for a saved scene holding only system queries", () => {
    saveScene((s) => [remoteQuery("load-all:x", s.sourceId, s.sourceName, "system")]);
    captureSavedSceneAtBoot();
    const { container } = render(<ContinueSavedSceneOffer />);
    expect(container.textContent).toBe("");
  });

  it("offers the saved scene with its user query count, and restores it on click", async () => {
    saveScene((s) => [
      remoteQuery("remote:a", s.sourceId, s.sourceName, "user"),
      remoteQuery("remote:b", s.sourceId, s.sourceName, "user"),
    ]);
    captureSavedSceneAtBoot();
    render(<ContinueSavedSceneOffer />);
    const button = screen.getByRole("button", { name: "Continue where you left off (2 queries)" });

    await act(async () => {
      fireEvent.click(button);
    });

    await vi.waitFor(() => expect(useGraphStore.getState().brain.graph.order).toBe(393));
    expect(useNamedQueryStore.getState().queries.map((q) => q.id).sort()).toEqual(["remote:a", "remote:b"]);
    // Used: it does not come back.
    expect(screen.queryByRole("button", { name: /Continue where you left off/ })).toBeNull();
  });

  it("reads the save once at boot, so this session's autosave can't change what is offered", () => {
    saveScene((s) => [remoteQuery("remote:a", s.sourceId, s.sourceName, "user")]);
    captureSavedSceneAtBoot();
    localStorage.setItem(STATIC_WORKSPACE_KEY, JSON.stringify({ version: 1, sources: [], namedQueries: [] }));
    render(<ContinueSavedSceneOffer />);
    expect(screen.getByRole("button", { name: "Continue where you left off (1 query)" })).toBeTruthy();
  });

  it("can be dismissed", () => {
    saveScene((s) => [remoteQuery("remote:a", s.sourceId, s.sourceName, "user")]);
    captureSavedSceneAtBoot();
    render(<ContinueSavedSceneOffer />);
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByRole("button", { name: /Continue where you left off/ })).toBeNull();
  });

  // #186: the row never wrapped, so at 375 px Dismiss sat at 368 to 389 px, past the screen's
  // edge, and made the Scene 14 px wider than the screen. jsdom lays nothing out, so this pins
  // the classes; the offer at 375 px is checked live.
  it("wraps below sm, the buttons on a row of their own, so Dismiss stays on the screen", () => {
    saveScene((s) => [remoteQuery("remote:a", s.sourceId, s.sourceName, "user")]);
    captureSavedSceneAtBoot();
    render(<ContinueSavedSceneOffer />);
    const dismiss = screen.getByRole("button", { name: "Dismiss" });
    const buttons = dismiss.parentElement!;
    const row = buttons.parentElement!;
    expect(row.classList.contains("max-sm:flex-wrap")).toBe(true);
    expect(buttons.classList.contains("max-sm:w-full")).toBe(true);
    // The buttons hold their width from sm only; below it they may narrow with the card.
    expect(buttons.classList.contains("sm:shrink-0")).toBe(true);
    expect(buttons.classList.contains("shrink-0")).toBe(false);
    expect(buttons.classList.contains("min-w-0")).toBe(true);
    // Dismiss is the part that never gives way.
    expect(dismiss.classList.contains("shrink-0")).toBe(true);
  });

  it("is withdrawn once the visitor has started something new this session", () => {
    saveScene((s) => [remoteQuery("remote:a", s.sourceId, s.sourceName, "user")]);
    captureSavedSceneAtBoot();
    useSessionQueryActivityStore.setState({ hasRunQuery: true });
    const { container } = render(<ContinueSavedSceneOffer />);
    expect(container.textContent).toBe("");
  });
});
