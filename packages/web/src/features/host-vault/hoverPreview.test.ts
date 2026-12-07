// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/features/obsidian-connector/obsidianDataset", () => ({
  isObsidianDataset: (id: string) => id === "imported-vault-abc",
}));

import { startHoverPreview } from "./hoverPreview";

import { useHoverStore } from "@/entities/brain/store/hoverStore";
import { useInteractivePathStore } from "@/features/interaction/state/interactivePathStore";
import { setAppScope } from "@/shared/host/appScope";
import { browserHost } from "@/shared/host/browserHost";

const hover = (...ids: string[]) => useHoverStore.setState({ hoveredNodeIds: new Set(ids) });

const setup = () => {
  const root = document.body.appendChild(document.createElement("div"));
  const scene = root.appendChild(document.createElement("div"));
  scene.setAttribute("data-scene-host", "");
  const undoScope = setAppScope({ root, portals: document.body.appendChild(document.createElement("div")) });
  const hoverNote = vi.fn();
  const stop = startHoverPreview({ ...browserHost, kind: "obsidian", hoverNote });
  return {
    scene,
    hoverNote,
    teardown: () => {
      stop();
      undoScope();
    },
  };
};

describe("hover previews (plugin spec §9, R12)", () => {
  afterEach(() => {
    useHoverStore.setState({ hoveredNodeIds: new Set() });
    useInteractivePathStore.getState().reset();
    document.body.innerHTML = "";
  });

  it("asks the host to preview a hovered vault note with the last real pointer event, anchored on the Scene", () => {
    const { scene, hoverNote, teardown } = setup();
    const move = new MouseEvent("pointermove", { clientX: 10, clientY: 20, metaKey: true });
    window.dispatchEvent(move);
    hover("imported-vault-abc:a.md");
    hover("imported-vault-abc:a.md");
    hover("imported-vault-abc:folder");
    expect(hoverNote).toHaveBeenCalledOnce();
    expect(hoverNote).toHaveBeenCalledWith("a.md", move, scene);
    teardown();
  });

  it("previews nothing while a button is held (a drag) or while a path is being drawn", () => {
    const { hoverNote, teardown } = setup();
    window.dispatchEvent(new MouseEvent("pointermove", { buttons: 1 }));
    hover("imported-vault-abc:a.md");
    hover();
    expect(hoverNote).not.toHaveBeenCalled();
    window.dispatchEvent(new MouseEvent("pointermove", { buttons: 0 }));
    useInteractivePathStore.getState().activate("n");
    hover("imported-vault-abc:b.md");
    hover();
    expect(hoverNote).not.toHaveBeenCalled();
    useInteractivePathStore.getState().deactivate();
    hover("imported-vault-abc:b.md");
    expect(hoverNote).toHaveBeenCalledOnce();
    teardown();
  });

  it("does nothing for a host that cannot preview, and stops listening once stopped", () => {
    expect(startHoverPreview({ ...browserHost })()).toBeUndefined();
    const { hoverNote, teardown } = setup();
    window.dispatchEvent(new MouseEvent("pointermove"));
    teardown();
    hover("imported-vault-abc:a.md");
    expect(hoverNote).not.toHaveBeenCalled();
  });
});
