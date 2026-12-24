// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter, Outlet, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AppRouter } from "./AppRouter";

import { useSceneDataSourceStore, type DataSource } from "@/entities/source/sceneDataSourceStore";
import { useDatasetsDrawerStore } from "@/features/datasets/drawer/datasetsDrawerStore";
import { browserHost } from "@/shared/host/browserHost";
import { setHost } from "@/shared/host/currentHost";

// No session, and no stub one either: the Scene and Settings are public by design (#178), so every
// route here must open for a visitor who never signed in.
const auth = vi.hoisted(() => ({ session: null, loading: false }));
vi.mock("@/shared/auth/AuthProvider", () => ({ useAuth: () => auth }));
// The Scene's layer (three.js) stands in as a marked outlet.
vi.mock("@/app/AppShell", () => ({
  AppShell: () => (
    <div data-testid="scene-layer">
      <Outlet context={{ sceneOpen: true }} />
    </div>
  ),
}));
vi.mock("@/app/sceneBoot", () => ({ bootScene: () => Promise.resolve() }));
vi.mock("@/features/scene/SceneRoute", () => ({ SceneRoute: () => <SceneStub /> }));
vi.mock("@/features/scene/sharing/SharedSceneRoute", () => ({ SharedSceneRoute: () => <SceneStub /> }));

const SceneStub = () => {
  const location = useLocation();
  return <div data-testid="scene">{location.pathname}</div>;
};

const landingPath = async (path: string) => {
  render(
    <MemoryRouter initialEntries={[path]}>
      <AppRouter />
    </MemoryRouter>,
  );
  // The first route loads the lazy app modules cold, which can take longer than findBy's 1 s.
  return (await screen.findByTestId("scene", undefined, { timeout: 5000 })).textContent;
};

const inScene = (sourceId: string): DataSource => ({
  sourceId,
  sourceName: "Engine",
  connectorId: "imported",
  status: "loaded",
  spawnedKinds: new Set(),
});

beforeEach(() => {
  useSceneDataSourceStore.setState({ attachedSources: new Map() });
  useDatasetsDrawerStore.setState({ open: false, openedSourceId: null });
});

afterEach(cleanup);

describe("AppRouter", () => {
  it("opens the scene at the root", async () => {
    expect(await landingPath("/")).toBe("/scene");
  });

  // obsidian-launch 315: a host with settings of its own has no Settings page, whatever asks for it.
  it("sends /settings to the scene in a host with settings of its own", async () => {
    const undo = setHost({ ...browserHost, kind: "obsidian", openSettings: () => undefined });
    try {
      expect(await landingPath("/settings")).toBe("/scene");
    } finally {
      undo();
    }
  });

  // Ontology Packs retired (#146); ready mappings in the Datasets drawer replace them. An old
  // bookmark lands on the Scene rather than an unknown route.
  it("sends an old /ontology-packs link to the scene", async () => {
    expect(await landingPath("/ontology-packs?pack=abc")).toBe("/scene");
  });

  // The app sidebar, /sources and the dashboard retired (#177): the Datasets drawer holds every
  // Dataset now.
  it.each(["/sources", "/sources?tab=attached", "/dashboard"])("sends an old %s link to the scene", async (path) => {
    expect(await landingPath(path)).toBe("/scene");
    expect(useDatasetsDrawerStore.getState().open).toBe(false);
  });

  it("opens the Datasets drawer on the Dataset an old /sources/:id link names, when it is in the Scene", async () => {
    useSceneDataSourceStore.setState({ attachedSources: new Map([["engine", inScene("engine")]]) });

    expect(await landingPath("/sources/engine")).toBe("/scene");
    expect(useDatasetsDrawerStore.getState()).toMatchObject({ open: true, openedSourceId: "engine" });
  });

  // A fresh boot has nothing attached yet: the Scene attaches its sources after it mounts.
  it("opens the drawer on the Dataset an old /sources/:id link names once the Scene attaches it", async () => {
    expect(await landingPath("/sources/engine")).toBe("/scene");
    expect(useDatasetsDrawerStore.getState()).toMatchObject({ open: false, openedSourceId: null });

    useSceneDataSourceStore.setState({ attachedSources: new Map([["engine", inScene("engine")]]) });
    expect(useDatasetsDrawerStore.getState()).toMatchObject({ open: true, openedSourceId: "engine" });
  });

  it("opens only the scene for an old /sources/:id link whose Dataset is not in the Scene", async () => {
    useSceneDataSourceStore.setState({ attachedSources: new Map([["engine", inScene("engine")]]) });

    expect(await landingPath("/sources/gone")).toBe("/scene");
    expect(useDatasetsDrawerStore.getState()).toMatchObject({ open: false, openedSourceId: null });
  });

  // #178: the gate no longer wraps the Scene, so no session (not even static mode's stub) is needed.
  it.each(["/scene", "/shared/abc123"])("opens %s without a session, inside the Scene's layer", async (path) => {
    render(
      <MemoryRouter initialEntries={[path]}>
        <AppRouter />
      </MemoryRouter>,
    );
    const layer = await screen.findByTestId("scene-layer");
    expect(layer.textContent).toBe(path);
  });

  it("opens Settings to everyone, on its own page, without loading the Scene", async () => {
    render(
      <MemoryRouter initialEntries={["/settings"]}>
        <AppRouter />
      </MemoryRouter>,
    );
    expect(await screen.findByRole("heading", { level: 1, name: "Settings" })).toBeTruthy();
    expect(screen.getByRole("radiogroup", { name: "Theme" })).toBeTruthy();
    expect(screen.queryByTestId("scene-layer")).toBeNull();
  });

  // #204: a fresh tab on /workspace has no Scene alive, so the page has nothing to read.
  it("opens the Workspace overview on its own as Nothing is open, without loading the Scene", async () => {
    render(
      <MemoryRouter initialEntries={["/workspace"]}>
        <AppRouter />
      </MemoryRouter>,
    );
    expect(await screen.findByRole("heading", { level: 1, name: "Workspace" })).toBeTruthy();
    expect(screen.getByRole("heading", { level: 2, name: "Nothing is open" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open the Scene" }).getAttribute("href")).toBe("/scene");
    expect(screen.queryByTestId("scene-layer")).toBeNull();
  });

  // #205: so does a fresh tab on a Dataset's page, whichever part its address names.
  it.each(["/workspace/datasets/engine", "/workspace/datasets/engine/files", "/workspace/datasets/engine/mapping"])(
    "opens %s on its own as Nothing is open, without loading the Scene",
    async (path) => {
      render(
        <MemoryRouter initialEntries={[path]}>
          <AppRouter />
        </MemoryRouter>,
      );
      expect(await screen.findByRole("heading", { level: 2, name: "Nothing is open" })).toBeTruthy();
      expect(screen.getByRole("link", { name: "Open the Scene" }).getAttribute("href")).toBe("/scene");
      expect(screen.queryByTestId("scene-layer")).toBeNull();
    },
  );

  // #201: the Connectors page and each Connector's page are public, and open with no Scene.
  it("opens the Connectors page to everyone, with every official Connector as a card, without loading the Scene", async () => {
    render(
      <MemoryRouter initialEntries={["/connectors"]}>
        <AppRouter />
      </MemoryRouter>,
    );
    expect(await screen.findByRole("heading", { level: 1, name: "Connectors" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Graphify" }).getAttribute("href")).toBe("/connectors/graphify");
    expect(screen.getByRole("link", { name: "Wikidata" }).getAttribute("href")).toBe("/connectors/wikidata");
    expect(screen.queryByTestId("scene-layer")).toBeNull();
  });

  it("opens a Connector's own page on its own, and an address no Connector has as No Connector here", async () => {
    render(
      <MemoryRouter initialEntries={["/connectors/graphify"]}>
        <AppRouter />
      </MemoryRouter>,
    );
    expect(await screen.findByRole("heading", { level: 1, name: /^Graphify/ })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Use it in the Scene" }).getAttribute("href")).toBe("/scene");
    expect(screen.queryByTestId("scene-layer")).toBeNull();
    cleanup();

    render(
      <MemoryRouter initialEntries={["/connectors/nowhere"]}>
        <AppRouter />
      </MemoryRouter>,
    );
    expect(await screen.findByRole("heading", { level: 1, name: "No Connector here" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "See every Connector" }).getAttribute("href")).toBe("/connectors");
  });

  it.each(["/pricing", "/account", "/nope"])("says %s is not there, with one link to the Scene", async (path) => {
    render(
      <MemoryRouter initialEntries={[path]}>
        <AppRouter />
      </MemoryRouter>,
    );
    expect(await screen.findByRole("heading", { level: 1, name: "Page not found" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open the Scene" }).getAttribute("href")).toBe("/scene");
    expect(screen.queryByTestId("scene-layer")).toBeNull();
  });
});
