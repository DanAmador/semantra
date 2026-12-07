// @vitest-environment jsdom
// #187 (audit L7): Share and Save are opened from the toolbar's and the Workspace menu's own state, not
// through a DialogTrigger, and used to leave focus on <body> when they closed. These run the real dialogs.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/shared/config/staticMode", () => ({ isStaticMode: false }));
vi.mock("@/shared/api/supabaseClient", () => ({ isSupabaseConfigured: () => true, supabase: null }));
vi.mock("@/shared/auth/AuthProvider", () => ({ useAuth: () => ({ session: null }) }));

import { SceneToolbar } from "./SceneToolbar";
import { WorkspaceMenu } from "./WorkspaceMenu";

import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import { SceneFitProvider, fitForWidth } from "@/features/shell/zones/sceneFit";

const renderToolbar = () =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <SceneToolbar />
      </MemoryRouter>
    </QueryClientProvider>,
  );

/** A keyboard activation: the button has focus when its click runs. */
const press = (button: HTMLElement) => {
  button.focus();
  fireEvent.click(button);
};

const CLOSERS: readonly [string, (dialog: HTMLElement) => void][] = [
  ["Cancel", (dialog) => fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }))],
  ["Escape", (dialog) => fireEvent.keyDown(dialog, { key: "Escape" })],
  ["the close button", (dialog) => fireEvent.click(within(dialog).getByRole("button", { name: "Close" }))],
];

describe("SceneToolbar, focus after a dialog closes (#187)", () => {
  beforeEach(() => {
    useSceneDataSourceStore.getState().attachSource("source-1", "Sample", "imported");
  });
  afterEach(() => {
    cleanup();
    useSceneDataSourceStore.getState().detachSource("source-1");
  });

  it.each(CLOSERS)("returns focus to the Share button after %s", async (_closer, close) => {
    renderToolbar();
    const toolbar = screen.getByRole("toolbar", { name: "Scene tools" });
    const opener = within(toolbar).getByRole("button", { name: "Share" });
    press(opener);
    const dialog = await screen.findByRole("dialog", { name: "Share this scene" });
    await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));

    close(dialog);
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Share this scene" })).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(opener));
  });

  // Save is a row of the Workspace menu (ticket quiet-scene/132): the menu closes when the dialog takes
  // focus, and focus returns to the menu's button. Signed out, Save opens its sign-in prompt (#219).
  it.each(CLOSERS)("returns focus to the Workspace menu's button after Save's dialog closes with %s", async (_closer, close) => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter>
          <WorkspaceMenu />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    const opener = screen.getByRole("button", { name: "Workspace menu" });
    press(opener);
    press(within(screen.getByRole("dialog", { name: "Workspace menu" })).getByRole("button", { name: "Save" }));
    const dialog = await screen.findByRole("dialog", { name: "Sign in to save this Workspace" });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Workspace menu" })).toBeNull());

    close(dialog);
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Sign in to save this Workspace" })).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(opener));
  });

  // In a Thin Scene Share is a row of the More actions menu, which closes when the dialog takes focus.
  it("returns focus to More actions after Share was opened from its row", async () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter>
          <SceneFitProvider value={fitForWidth(17.25)}>
            <SceneToolbar />
          </SceneFitProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    const more = screen.getByRole("button", { name: "More actions" });
    press(more);
    press(within(screen.getByRole("dialog", { name: "More actions" })).getByRole("button", { name: "Share" }));
    const dialog = await screen.findByRole("dialog", { name: "Share this scene" });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "More actions" })).toBeNull());

    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(document.activeElement).toBe(more));
  });
});
