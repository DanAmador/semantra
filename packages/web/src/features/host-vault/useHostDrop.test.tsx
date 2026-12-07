// packages/web/src/features/host-vault/useHostDrop.test.tsx
// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { toast } from "sonner";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("sonner", () => ({ toast: { error: vi.fn() } }));
// The drop goes through the host's own command path (hostCommands), which asks hostVaultSync whether the vault is present.
vi.mock("./hostVaultSync", () => ({
  hostVaultDatasetId: () => "imported-vault-abc",
  presentHostVaultDatasetId: () => "imported-vault-abc",
  onHostVaultReady: () => () => undefined,
}));
vi.mock("./vaultDrop", () => ({
  showOnlyVaultItems: vi.fn(async () => undefined),
  vaultDropQueryId: (id: string) => `vault-drop:${id}`,
  withVaultDrop: vi.fn(async () => undefined),
}));
vi.mock("@/features/scene/query-explorer/structuralQueryControls", () => ({ setStructuralEnabled: vi.fn(async () => undefined) }));

import { startHostCommands } from "./hostCommands";
import { HOST_DROP_COPY, useHostDrop } from "./useHostDrop";
import { showOnlyVaultItems } from "./vaultDrop";

import { setAppScope } from "@/shared/host/appScope";
import { browserHost } from "@/shared/host/browserHost";
import { setHost } from "@/shared/host/currentHost";
import { createHostCommands, type HostItems } from "@/shared/host/hostPort";

const drag = (type: string): DragEvent => new Event(type, { cancelable: true }) as DragEvent;
const withDrops = (read: () => HostItems | null) =>
  setHost({ ...browserHost, kind: "obsidian", drops: { canRead: () => true, read } });

describe("useHostDrop (plugin spec §10)", () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("claims a drag the host can read, and shows only what was dropped", () => {
    // The drop goes the host commands' own way, as the embedded mount starts it.
    const stopCommands = startHostCommands({ onCommand: createHostCommands().onCommand } as never);
    const undo = withDrops(() => ({ notes: [], folders: ["f"] }));
    const { result } = renderHook(() => useHostDrop());
    const over = drag("dragover");
    act(() => {
      expect(result.current.onDragOver(over)).toBe(true);
    });
    expect(over.defaultPrevented).toBe(true);
    expect(result.current.over).toBe(true);
    act(() => {
      expect(result.current.onDrop(drag("drop"))).toBe(true);
    });
    expect(result.current.over).toBe(false);
    expect(showOnlyVaultItems).toHaveBeenCalledWith("imported-vault-abc", { notes: [], folders: ["f"] });
    undo();
    stopCommands();
  });

  it("says so when the host cannot name what was dropped", () => {
    const undo = withDrops(() => null);
    const { result } = renderHook(() => useHostDrop());
    act(() => {
      result.current.onDrop(drag("drop"));
    });
    expect(toast.error).toHaveBeenCalledWith(HOST_DROP_COPY.unreadable);
    expect(showOnlyVaultItems).not.toHaveBeenCalled();
    undo();
  });

  it("leaves every drag alone under a browser host", () => {
    const { result } = renderHook(() => useHostDrop());
    const over = drag("dragover");
    expect(result.current.onDragOver(over)).toBe(false);
    expect(over.defaultPrevented).toBe(false);
    expect(result.current.over).toBe(false);
  });

  // A drag from Obsidian's file explorer starts outside the app's root: it is the app's once it is over the root.
  it("claims the drag over the app's root only, never over the host's own UI", () => {
    const root = document.body.appendChild(document.createElement("div"));
    const portals = document.body.appendChild(document.createElement("div"));
    const explorer = document.body.appendChild(document.createElement("div"));
    const scene = root.appendChild(document.createElement("div"));
    const unscope = setAppScope({ root, portals });
    const undo = withDrops(() => ({ notes: ["a.md"], folders: [] }));
    const { result } = renderHook(() => useHostDrop());
    const claimed: boolean[] = [];
    const listen = (element: HTMLElement) =>
      element.addEventListener("dragover", (event) => claimed.push(result.current.onDragOver(event as DragEvent)));
    listen(explorer);
    listen(scene);
    const outside = drag("dragover");
    act(() => {
      explorer.dispatchEvent(outside);
    });
    expect(claimed).toEqual([false]);
    expect(outside.defaultPrevented).toBe(false);
    expect(result.current.over).toBe(false);
    const inside = drag("dragover");
    act(() => {
      scene.dispatchEvent(inside);
    });
    expect(claimed).toEqual([false, true]);
    expect(inside.defaultPrevented).toBe(true);
    expect(result.current.over).toBe(true);
    undo();
    unscope();
    root.remove();
    portals.remove();
    explorer.remove();
  });
});
