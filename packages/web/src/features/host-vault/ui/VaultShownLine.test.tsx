// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const world = vi.hoisted(() => ({ host: null as unknown }));
const showWholeVault = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock("../hostVaultSync", () => ({ useHostVaultReady: () => true, presentHostVaultDatasetId: () => "v" }));
vi.mock("../wholeVault", () => ({ showWholeVault }));
vi.mock("@/shared/host/currentHost", async (original) => ({ ...(await original<object>()), getHost: () => world.host }));
vi.mock("@/entities/brain/store", () => ({
  useGraphStore: (pick: (s: unknown) => unknown) => pick({ brain: { graph: { order: 8 } } }),
}));
vi.mock("@/entities/brain/store/useGraphEvents", () => ({ useGraphEvents: () => undefined }));

import { VaultShownLine } from "./VaultShownLine";

import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { browserHost } from "@/shared/host/browserHost";
import { createHostValue } from "@/shared/host/hostPort";
import { useHostShownStore } from "@/shared/store/hostShownStore";

describe("the line that says what the plugin's pane shows", () => {
  const activeNote = createHostValue<string | null>("Lisbon.md");
  beforeEach(() => {
    activeNote.set("Lisbon.md");
    world.host = { ...browserHost, kind: "obsidian", activeNote };
    useHostShownStore.setState({ pinned: false, answered: "Lisbon.md" });
    useNamedQueryStore.setState({
      queries: [{
        id: "vault-drop:v", handle: "vault", label: "From Obsidian: Lisbon", enabled: true,
        producer: { kind: "remote", plan: { kind: "remote", connectorId: "imported", sourceId: "v", sourceName: "V", operation: { kind: "load", within: { roots: ["Lisbon.md"], hops: 1 } } } },
      }],
    } as never);
  });
  afterEach(cleanup);

  it("keeps the note with the pin, and lets the open note be asked for again when it goes", () => {
    render(<VaultShownLine />);
    fireEvent.click(screen.getByRole("button", { name: "Keep this note" }));
    expect(useHostShownStore.getState().pinned).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Follow the open note" }));
    expect(useHostShownStore.getState()).toMatchObject({ pinned: false, answered: null });
  });

  it("has no pin while no open note is followed, and its cross says where it goes", () => {
    render(<VaultShownLine />);
    act(() => activeNote.set(null));
    expect(screen.queryByRole("button", { name: "Keep this note" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show the whole vault" }));
    expect(showWholeVault).toHaveBeenCalledOnce();
  });
});
