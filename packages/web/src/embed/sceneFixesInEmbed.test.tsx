// @vitest-environment jsdom
// Tonight's scene-ux fixes (098, 093, 087, 089), checked where the plugin runs the Scene: mounted by
// `mountSemantra`, with the app scope set to the host's root and the portals on a container of their own,
// beside host UI the Scene must leave alone (semantra/plugin-release/102). `AppRoot` is the one stand-in:
// each test says which parts of the Scene it puts in the root, the rest is the embed as shipped.
import type { VaultIndexSnapshot } from "@semantra/core";
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/shared/config/staticMode", () => ({ isStaticMode: true, mockApiEnabled: false }));
vi.mock("@/app/sceneBoot", () => ({ bootScene: vi.fn(async () => undefined) }));
const scene = vi.hoisted(() => ({ ui: (() => null) as () => ReactNode }));
vi.mock("@/app/AppRoot", () => ({ AppRoot: () => scene.ui() }));
vi.mock("@/shared/api/mock/staticFetch", () => ({}));

import { mountSemantra, type SemantraMount } from "./mountSemantra";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store";
import "@/entities/query/lib/connectors";
import { useImportedDatasetStore } from "@/entities/query/lib/importedConnector/datasetStore";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import { CommandPaletteContent } from "@/features/command-palette/CommandPalette";
import { DatasetsFaces } from "@/features/datasets/drawer/__fixtures__/DatasetsFaces";
import { useDatasetsDrawerStore } from "@/features/datasets/drawer/datasetsDrawerStore";
import { showWholeVault } from "@/features/host-vault/hostCommands";
import { HOST_GLUE } from "@/features/host-vault/hostGlue";
import { forgetHostVault, hostVaultDatasetId, presentHostVaultDatasetId, startHostVaultSync } from "@/features/host-vault/hostVaultSync";
import { VAULT_START_COPY, VaultStartCard } from "@/features/host-vault/ui/VaultStartCard";
import { useKeyboardAdapter } from "@/features/interaction/adapters/useKeyboardAdapter";
import { useInteractionHubStore } from "@/features/interaction/state/interactionHubStore";
import { useRadialMenuStore } from "@/features/interaction/state/radialMenuStore";
import { clearSelection } from "@/features/interaction/state/selectionActions";
import { CanvasContextMenu } from "@/features/interaction/ui/CanvasContextMenu/CanvasContextMenu";
import { EMPTY_FOLD_PLAN } from "@/features/scene/derivation/fold/foldPlan";
import { publishFoldPlan } from "@/features/scene/derivation/fold/foldPlanStore";
import { portalContainer } from "@/shared/host/appScope";
import { browserHost } from "@/shared/host/browserHost";
import { createHostValue, type HostPort } from "@/shared/host/hostPort";
import { installCommandPaletteDom } from "@/shared/test/commandPaletteDom";

installCommandPaletteDom();

const mounts: SemantraMount[] = [];

/** What the plugin does: the Scene into an element of the host's view, with a host UI field of its own beside it. */
const mountInHost = (ui: () => ReactNode, host: Partial<HostPort> = {}) => {
  const hostField = document.body.appendChild(document.createElement("input"));
  hostField.setAttribute("aria-label", "Host search");
  // Not an input: the Scene's keys already skip those, so an input would not tell a scoped Escape from an unscoped one.
  const hostButton = document.body.appendChild(document.createElement("button"));
  hostButton.textContent = "Host ribbon";
  const element = document.body.appendChild(document.createElement("div"));
  scene.ui = ui;
  mounts.push(mountSemantra(element, { ...browserHost, kind: "obsidian", ...host }));
  return { element, hostField, hostButton };
};

const sceneReady = (element: HTMLElement) => waitFor(() => expect(element.querySelector("[data-scene]")).not.toBeNull());

beforeEach(() => {
  HOST_GLUE.length = 0;
  useRadialMenuStore.getState().closeMenu?.();
});
afterEach(() => {
  for (const mount of mounts.splice(0)) mount.unmount();
  cleanup();
  document.body.innerHTML = "";
  HOST_GLUE.length = 0;
  vi.restoreAllMocks();
});

/** 098: the Scene's right-click menu, with the Scene's key adapter listening, as in the plugin. */
describe("the right-click menu's Escape in the embed (098)", () => {
  const WithAdapter = () => {
    useKeyboardAdapter();
    return (
      <div data-scene="">
        <button type="button">In the Scene</button>
        <CanvasContextMenu />
      </div>
    );
  };
  const openMenu = () => act(() => useRadialMenuStore.getState().openMenu({ x: 0, y: 0, z: 0 }, { x: 200, y: 200 }, "canvas"));

  afterEach(() => {
    act(() => useRadialMenuStore.getState().closeMenu());
  });

  it("closes the menu from Escape on its first item, the menu being in the portals beside the root", async () => {
    const { element } = mountInHost(() => <WithAdapter />);
    await sceneReady(element);
    openMenu();
    const menu = await screen.findByRole("menu");
    expect(portalContainer()!.contains(menu)).toBe(true);
    expect(element.contains(menu)).toBe(false);
    const first = menu.querySelector<HTMLButtonElement>("button:not(:disabled)")!;
    expect(document.activeElement).toBe(first);

    fireEvent.keyDown(first, { key: "Escape" });

    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  });

  it("leaves Escape from the host's own UI alone: the menu stays open and the Scene clears nothing", async () => {
    const dispatch = vi.spyOn(useInteractionHubStore.getState(), "dispatch");
    const { element, hostButton } = mountInHost(() => <WithAdapter />);
    await sceneReady(element);
    openMenu();
    await screen.findByRole("menu");
    hostButton.focus();

    const pressed = fireEvent.keyDown(hostButton, { key: "Escape" });

    expect(pressed).toBe(true); // nothing called preventDefault: the host keeps its Escape
    expect(dispatch).not.toHaveBeenCalled();
    expect(screen.getByRole("menu")).toBeTruthy();
  });

  it("does take the same Escape from inside the Scene (so the test above can fail)", async () => {
    const dispatch = vi.spyOn(useInteractionHubStore.getState(), "dispatch");
    const { element } = mountInHost(() => <WithAdapter />);
    await sceneReady(element);
    const inScene = within(element).getByRole("button", { name: "In the Scene" });
    inScene.focus();

    fireEvent.keyDown(inScene, { key: "Escape" });

    expect(dispatch).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ type: "clear" }));
  });
});

/** 093: the host vault's Dataset in the Datasets Panel, read from a real host snapshot by the real sync. */
describe("the host vault's Dataset in the embed (093)", () => {
  const snapshot = (...paths: string[]): VaultIndexSnapshot => ({
    name: "Second Brain",
    // Each note links to the first, so the vault has the links the reader looks for.
    notes: paths.map((path, at) => ({
      path,
      text: `# ${path}`,
      modified: 1,
      size: 10,
      refs: at === 0 ? [] : [{ kind: "link" as const, target: paths[0]! }],
      tags: [],
    })),
  });
  const Datasets = () => (
    <MemoryRouter>
      <div data-scene="">
        <DatasetsFaces />
      </div>
    </MemoryRouter>
  );

  beforeEach(() => {
    useNamedQueryStore.getState().clear();
    useSceneDataSourceStore.getState().clearAll();
    useGraphStore.getState().resetScene();
    useImportedDatasetStore.getState().clear();
    useDatasetsDrawerStore.setState({ open: false, face: "scene", openedSourceId: null, openedEntryId: null, markedSourceIds: [] });
  });
  afterEach(() => {
    forgetHostVault();
  });

  /** The Scene open on the Datasets Panel, the host's vault synced in. Resolves with the vault row's name. */
  const withVault = async (...paths: string[]) => {
    HOST_GLUE.push(startHostVaultSync);
    const vault = createHostValue<VaultIndexSnapshot | null>(null);
    const { element } = mountInHost(() => <Datasets />, { vault });
    await sceneReady(element);
    act(() => useDatasetsDrawerStore.getState().setOpen(true));
    vault.set(snapshot(...paths));
    // The vault opens with nothing drawn: Show the whole vault puts its notes in the Scene.
    await waitFor(() => expect(presentHostVaultDatasetId()).not.toBeNull());
    await act(() => showWholeVault());
    const name = await screen.findByRole("button", { name: /^Hide / }).then((eye) => eye.getAttribute("aria-label")!.slice("Hide ".length));
    return { vault, name };
  };

  it("has an eye but no Remove on its row or in its pane, and the eye hides it and shows it again", async () => {
    const { name } = await withVault("a.md", "b.md");
    // The id is set after the row is first drawn: the row must take the Remove off once it is.
    await waitFor(() => expect(hostVaultDatasetId()).not.toBeNull());
    await waitFor(() => expect(screen.queryByRole("button", { name: `Remove ${name} from the Scene` })).toBeNull());

    fireEvent.click(screen.getByRole("button", { name: `Hide ${name}` }));
    await screen.findByRole("button", { name: `Show ${name}` });
    expect(screen.getByRole("button", { name: `Show ${name}` }).getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(screen.getByRole("button", { name: `Show ${name}` }));
    await screen.findByRole("button", { name: `Hide ${name}` });

    fireEvent.click(screen.getByRole("button", { name: new RegExp(`^${name} `) }));
    const pane = within(await screen.findByRole("region", { name: `${name}, in the Scene` }));
    expect(pane.queryByRole("button", { name: "Remove from the Scene" })).toBeNull();
  });

  it("opens with nothing drawn, and the start card's Show the whole vault draws it and goes", async () => {
    HOST_GLUE.push(startHostVaultSync);
    const vault = createHostValue<VaultIndexSnapshot | null>(null);
    const { element } = mountInHost(() => <div data-scene=""><VaultStartCard /></div>, { vault });
    await sceneReady(element);
    expect(screen.getByText(VAULT_START_COPY.reading)).toBeTruthy();
    vault.set(snapshot("a.md", "b.md"));
    await waitFor(() => expect(presentHostVaultDatasetId()).not.toBeNull());
    expect(useGraphStore.getState().brain.graph.order).toBe(0);

    const whole = await screen.findByRole("button", { name: VAULT_START_COPY.wholeVault(2) });
    await waitFor(() => expect(whole.hasAttribute("disabled")).toBe(false));
    fireEvent.click(whole);
    await waitFor(() => expect(useGraphStore.getState().brain.graph.order).toBeGreaterThan(0));
    await waitFor(() => expect(screen.queryByText(VAULT_START_COPY.title)).toBeNull());
  });

  it("is updated in place by a later snapshot, hidden or not, and still has no Remove", async () => {
    const { vault, name } = await withVault("a.md", "b.md");
    const idBefore = hostVaultDatasetId();
    const rowText = () => screen.getByRole("button", { name: new RegExp(`^${name} `) }).textContent ?? "";
    const before = rowText();

    fireEvent.click(screen.getByRole("button", { name: `Hide ${name}` }));
    await screen.findByRole("button", { name: `Show ${name}` });
    vault.set(snapshot("a.md", "b.md", "c.md", "d.md"));

    await waitFor(() => expect(rowText()).not.toBe(before));
    expect(hostVaultDatasetId()).toBe(idBefore);
    expect(screen.getByRole("button", { name: `Show ${name}` })).toBeTruthy();
    expect(screen.queryByRole("button", { name: `Remove ${name} from the Scene` })).toBeNull();
  });
});

/** 087: the empty card's composer in a docked panel the dock reveals a few frames after the Scene mounts. */
describe("the card's composer focus in the embed (087)", () => {
  const panel = { hidden: true };
  /** A focus() that does nothing while the panel is hidden, as on an element inside `visibility:hidden`. */
  const hideUntilRevealed = () => {
    const real = HTMLTextAreaElement.prototype.focus;
    vi.spyOn(HTMLTextAreaElement.prototype, "focus").mockImplementation(function (this: HTMLTextAreaElement, options) {
      if (!panel.hidden) real.call(this, options);
    });
  };
  const Card = () => (
    <div data-scene="">
      {/* eslint-disable-next-line jsx-a11y/no-autofocus -- the prop under test */}
      <CommandPaletteContent sourceId="s" query="" setQuery={() => undefined} onClose={() => undefined} autoFocus inline />
    </div>
  );
  const composer = () => screen.getByRole("textbox", { name: "Query composer" });
  const wait = (ms: number) => act(() => new Promise<void>((resolve) => setTimeout(resolve, ms)));

  beforeEach(() => {
    panel.hidden = true;
    hideUntilRevealed();
  });

  it("takes focus once the panel is revealed", async () => {
    const { element } = mountInHost(() => <Card />);
    await sceneReady(element);
    await wait(200);
    expect(document.activeElement).not.toBe(composer());

    panel.hidden = false;

    await waitFor(() => expect(document.activeElement).toBe(composer()), { timeout: 1500 });
    expect(element.contains(document.activeElement)).toBe(true);
  });

  it("never takes focus from a host field the person picked before the panel was revealed", async () => {
    const { element, hostField } = mountInHost(() => <Card />);
    await sceneReady(element);
    await wait(200);
    hostField.focus();

    panel.hidden = false;
    await wait(400);

    expect(document.activeElement).toBe(hostField);
    expect(document.activeElement).not.toBe(composer());
  });
});

/** 089: a folded Group's hub, right-clicked in the Scene. */
describe("a folded hub's right-click menu in the embed (089)", () => {
  const ids = ["a0", "a1", "a2", "a3"];
  const foldHub = () => {
    const brain = createGraphologyBrain();
    for (const id of ids) {
      brain.mutate.addNode(id, { id, label: id.toUpperCase(), type: "Thing", active: true, properties: { source_file: `src/app/${id}.ts` } });
    }
    brain.mutate.updateNode("a0", { foldMemberCount: 4, foldGroupId: "louvain:rung", foldRung: 1 });
    for (const id of ids.slice(1)) brain.mutate.updateNode(id, { active: false, foldedInto: "a0" });
    useGraphStore.setState({ brain });
    publishFoldPlan(brain, {
      ...EMPTY_FOLD_PLAN,
      hubs: new Map([["a0", { hub: "a0", groupId: "louvain:rung", label: "top level", rung: 1, members: ids }]]),
    });
  };
  const openNodeMenu = (id: string) =>
    act(() => useRadialMenuStore.getState().openMenu({ x: 0, y: 0, z: 0 }, { x: 200, y: 200 }, "node", id));
  const items = (menu: HTMLElement) => within(menu).getAllByRole("menuitem").map((item) => item.textContent);

  beforeEach(() => {
    useNamedQueryStore.getState().clear();
    clearSelection("all");
    foldHub();
  });
  afterEach(() => {
    act(() => useRadialMenuStore.getState().closeMenu());
  });

  it("is the Group's menu, in the portals, and a node that is no hub keeps the node menu", async () => {
    useGraphStore.getState().brain.mutate.addNode("solo", { id: "solo", label: "Solo", type: "Thing", active: true });
    const { element } = mountInHost(() => (
      <div data-scene="">
        <CanvasContextMenu />
      </div>
    ));
    await sceneReady(element);

    openNodeMenu("a0");
    const hubMenu = await screen.findByRole("menu");
    expect(portalContainer()!.contains(hubMenu)).toBe(true);
    expect(within(hubMenu).getByText("top level · 4 nodes")).toBeTruthy();
    expect(items(hubMenu)).toEqual(["Open the GroupClick", "Frame the Group"]);
    expect(within(hubMenu).queryByText("A0")).toBeNull();

    act(() => useRadialMenuStore.getState().closeMenu());
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    openNodeMenu("solo");
    const nodeMenu = await screen.findByRole("menu");
    expect(items(nodeMenu)).toContain("Pin node");
    expect(items(nodeMenu)).not.toContain("Open the Group");
  });

  it("Frame the Group aims the camera at the hub and closes the menu", async () => {
    const dispatchIntent = vi.fn();
    useInteractionHubStore.setState({ dispatchIntent });
    const { element } = mountInHost(() => (
      <div data-scene="">
        <CanvasContextMenu />
      </div>
    ));
    await sceneReady(element);
    openNodeMenu("a0");

    fireEvent.click(await screen.findByRole("menuitem", { name: "Frame the Group" }));

    expect(dispatchIntent).toHaveBeenCalledWith({ type: "cameraFocus", mode: "manual", target: { type: "node", id: "a0" } });
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  });
});
