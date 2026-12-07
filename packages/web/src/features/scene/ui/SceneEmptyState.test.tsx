// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// UX5-M3: SceneEmptyState's job is purely container geometry, it must not
// re-implement `CommandPaletteContent`'s engine. Stub it so this file tests
// ONLY the "hide once the scene has nodes" gate.
// The stub records the props the embed hands the composer (autofocus, text).
const paletteProps = vi.hoisted(() => ({
  current: undefined as undefined | { autoFocus?: boolean; query: string; setQuery: (q: string) => void },
}));
vi.mock("@/features/command-palette/CommandPalette", () => ({
  CommandPaletteContent: (props: { autoFocus?: boolean; query: string; setQuery: (q: string) => void }) => {
    paletteProps.current = props;
    return <div data-testid="palette-stub" />;
  },
}));

// The jobs the pill reads, held by the test (a run's job starting, failing or finishing).
const jobsNow = vi.hoisted(() => ({ current: [] as Array<{ id: string; state: string }> }));
vi.mock("@/features/workspace/hooks/useActiveJobs", () => ({
  useActiveJobs: () => jobsNow.current,
}));

import {
  resolveEmptyStateLayout,
  SceneEmptyState,
} from "./SceneEmptyState";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store/graphStore";
import { useCommandPaletteStore } from "@/features/command-palette/commandPaletteStore";
import { useEmptySceneOfferSlot } from "@/features/scene/ui/emptySceneOfferSlot";
import { useTourStore } from "@/features/tour/tourStore";

/**
 * Part 1, the pure layout helper (§3.2/EL-R3). Unit-tested directly per the
 * brief's "prefer a testable seam" guidance, so the decision doesn't depend on
 * mounting the graph store.
 *
 * The old busy→`"docked"` collapse is gone with the multi-stage run it existed
 * for: a command now runs to completion on dispatch, so there is no in-between
 * state and the only input left is whether the scene has nodes.
 */
describe("resolveEmptyStateLayout (UX5-M3, pure)", () => {
  it("returns null once nodes have materialized", () => {
    expect(resolveEmptyStateLayout(true)).toBeNull();
  });

  it("returns 'centered' while the scene is empty", () => {
    expect(resolveEmptyStateLayout(false)).toBe("centered");
  });
});

describe("SceneEmptyState container (UX5-M3)", () => {
  beforeEach(() => {
    useGraphStore.setState({ brain: createGraphologyBrain() });
    // Pin the tour store rather than relying on its persisted defaults surviving.
    useTourStore.setState({ status: "idle", completedTourIds: [] });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("renders the full centered overlay when the scene is empty", () => {
    render(<SceneEmptyState sourceId="src-1" />);

    const section = screen.getByTestId("palette-stub").closest("section");
    expect(section?.getAttribute("data-empty-state-layout")).toBe("centered");
  });

  // One card (ticket semantra/quiet-scene/133): the field, then the sample and the file picker in
  // the slot `SceneDatasetDropTarget` fills. The tour is the palette's first row, not a button here.
  it("is one card: the field, then the import offer's slot, with no tour button or nested box", () => {
    render(<SceneEmptyState sourceId="src-1" />);

    const card = screen.getByTestId("palette-stub").closest("section")!;
    const slot = useEmptySceneOfferSlot.getState().slot;
    expect(slot?.hasAttribute("data-empty-scene-offer-slot")).toBe(true);
    expect(card.contains(slot)).toBe(true);
    // The slot follows the field.
    expect(
      screen.getByTestId("palette-stub").compareDocumentPosition(slot!) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: /show me how this works/i })).toBeNull();
    expect(card.textContent).not.toMatch(/new here|two minute/i);
    expect(card.querySelectorAll("section")).toHaveLength(0);
    expect(card.querySelector(".border-amber-500\\/25")).toBeNull();
  });

  // The card hands `SceneDatasetDropTarget` the slot while it shows, and takes it back with itself.
  it("hands the import offer its slot while the scene is empty", () => {
    const brain = useGraphStore.getState().brain;
    render(<SceneEmptyState sourceId="src-1" />);

    expect(useEmptySceneOfferSlot.getState().slot).not.toBeNull();

    act(() => useCommandPaletteStore.getState().open());
    expect(useEmptySceneOfferSlot.getState().slot).toBeNull();
    act(() => useCommandPaletteStore.getState().close());
    expect(useEmptySceneOfferSlot.getState().slot).not.toBeNull();

    act(() => {
      brain.mutate.addNode("n1", { id: "n1", label: "N1", type: "Entity", active: true });
    });
    expect(useEmptySceneOfferSlot.getState().slot).toBeNull();
  });

  // scene-ux R22: a short Scene scrolls the card inside itself, never past its edges.
  it("scrolls the card inside a short Scene (scene-ux R22)", () => {
    render(<SceneEmptyState sourceId="src-1" />);
    const card = screen.getByTestId("palette-stub").closest("section")!;
    expect(card.classList.contains("max-h-full")).toBe(true);
    expect(card.classList.contains("overflow-y-auto")).toBe(true);
  });

  it("returns null (unmounts) once the scene has materialized nodes", () => {
    const brain = createGraphologyBrain();
    brain.mutate.addNode("n1", {
      id: "n1",
      label: "N1",
      type: "Entity",
      active: true,
    });
    useGraphStore.setState({ brain });

    render(<SceneEmptyState sourceId="src-1" />);

    expect(screen.queryByTestId("palette-stub")).toBeNull();
  });
});

describe("SceneEmptyState layering and focus (#83, undo)", () => {
  beforeEach(() => {
    paletteProps.current = undefined;
    useGraphStore.setState({ brain: createGraphologyBrain() });
    useTourStore.setState({ status: "idle", completedTourIds: [] });
  });

  afterEach(() => {
    cleanup();
  });

  // Share, the cheatsheet and the toolbar menus portal at z-50; the card must
  // stay under them (it used to sit at z-[5010] and cover them), while still
  // covering the scene chrome's zones root (z-10).
  it("sits over the scene chrome but under every portal", () => {
    render(<SceneEmptyState sourceId="src-1" />);
    const overlay = screen.getByTestId("palette-stub").closest("section")!.parentElement!;
    const z = Number(/(?:^|\s)z-(\d+)(?:\s|$)/.exec(overlay.className)?.[1]);
    expect(z).toBeGreaterThan(10);
    expect(z).toBeLessThan(50);
  });

  it("autofocuses its prompt on a real first visit", () => {
    render(<SceneEmptyState sourceId="src-1" />);
    expect(paletteProps.current?.autoFocus).toBe(true);
  });

  it("comes back without focus or old text after the scene empties again", () => {
    const brain = useGraphStore.getState().brain;
    render(<SceneEmptyState sourceId="src-1" />);
    act(() => paletteProps.current?.setQuery("find Ada Lovelace"));
    expect(paletteProps.current?.query).toBe("find Ada Lovelace");

    // The command fills the scene, and the card yields.
    act(() => {
      brain.mutate.addNode("n1", { id: "n1", label: "N1", type: "Entity", active: true });
    });
    expect(screen.queryByTestId("palette-stub")).toBeNull();

    // An undo empties it again: the card returns, but must not grab the
    // keyboard (Shift+Cmd+Z would type into it instead of redoing).
    act(() => {
      brain.mutate.dropNode("n1");
    });
    expect(screen.getByTestId("palette-stub")).toBeTruthy();
    expect(paletteProps.current?.autoFocus).toBe(false);
    expect(paletteProps.current?.query).toBe("");
  });

  // Ticket 071: the box hosts the palette's own content, so it runs the pop-up's commands; it
  // yields while the pop-up is open, so two composers
  // never show at once, and comes back holding what was typed.
  it("yields while the pop-up is open, and keeps its text", () => {
    render(<SceneEmptyState sourceId="src-1" />);
    act(() => paletteProps.current?.setQuery("group by folder"));

    act(() => useCommandPaletteStore.getState().open());
    expect(screen.queryByTestId("palette-stub")).toBeNull();
    act(() => useCommandPaletteStore.getState().close());
    expect(screen.getByTestId("palette-stub")).toBeTruthy();
    expect(paletteProps.current?.query).toBe("group by folder");
  });

});

// Ticket 083: a command run from the pop-up on an empty Scene leaves no card behind while it runs
// (the jobs pill carries the feedback); it comes back once the run is over and the Scene is still bare.
describe("SceneEmptyState after a pop-up run (#83)", () => {
  const runFromPopup = () => {
    act(() => useCommandPaletteStore.getState().open());
    act(() => useCommandPaletteStore.getState().closeAfterRun());
  };

  beforeEach(() => {
    vi.useFakeTimers();
    jobsNow.current = [];
    useGraphStore.setState({ brain: createGraphologyBrain() });
    useTourStore.setState({ status: "idle", completedTourIds: [] });
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("stays hidden while the run's job is running", () => {
    const view = render(<SceneEmptyState sourceId="src-1" />);
    jobsNow.current = [{ id: "j1", state: "running" }];
    runFromPopup();
    act(() => void vi.advanceTimersByTime(5000));
    view.rerender(<SceneEmptyState sourceId="src-1" />);
    expect(screen.queryByTestId("palette-stub")).toBeNull();
  });

  it("comes back when the run's job fails and the Scene is still empty", () => {
    const view = render(<SceneEmptyState sourceId="src-1" />);
    jobsNow.current = [{ id: "j1", state: "running" }];
    runFromPopup();
    view.rerender(<SceneEmptyState sourceId="src-1" />);
    expect(screen.queryByTestId("palette-stub")).toBeNull();

    jobsNow.current = [{ id: "j1", state: "error" }];
    view.rerender(<SceneEmptyState sourceId="src-1" />);
    // Not at once: nodes may land a frame after "done".
    expect(screen.queryByTestId("palette-stub")).toBeNull();
    act(() => void vi.advanceTimersByTime(400));
    expect(screen.getByTestId("palette-stub")).toBeTruthy();
  });

  it("comes back after the grace when the run started no job at all", () => {
    render(<SceneEmptyState sourceId="src-1" />);
    runFromPopup();
    expect(screen.queryByTestId("palette-stub")).toBeNull();
    act(() => void vi.advanceTimersByTime(400));
    expect(screen.getByTestId("palette-stub")).toBeTruthy();
  });

  it("stays hidden when the job ends with nodes on the Scene", () => {
    const brain = useGraphStore.getState().brain;
    const view = render(<SceneEmptyState sourceId="src-1" />);
    jobsNow.current = [{ id: "j1", state: "running" }];
    runFromPopup();
    act(() => {
      brain.mutate.addNode("n1", { id: "n1", label: "N1", type: "Entity", active: true });
    });
    jobsNow.current = [{ id: "j1", state: "done" }];
    view.rerender(<SceneEmptyState sourceId="src-1" />);
    act(() => void vi.advanceTimersByTime(1000));
    expect(screen.queryByTestId("palette-stub")).toBeNull();
  });

  it("returns on an empty Scene after an undo, once the nodes had landed", () => {
    const brain = useGraphStore.getState().brain;
    render(<SceneEmptyState sourceId="src-1" />);
    runFromPopup();
    act(() => {
      brain.mutate.addNode("n1", { id: "n1", label: "N1", type: "Entity", active: true });
    });
    act(() => {
      brain.mutate.dropNode("n1");
    });
    expect(screen.getByTestId("palette-stub")).toBeTruthy();
  });

  it("does not hold the card for a run that closes the pop-up over a filled Scene", () => {
    const brain = useGraphStore.getState().brain;
    brain.mutate.addNode("n1", { id: "n1", label: "N1", type: "Entity", active: true });
    render(<SceneEmptyState sourceId="src-1" />);
    runFromPopup();
    act(() => {
      brain.mutate.dropNode("n1");
    });
    expect(screen.getByTestId("palette-stub")).toBeTruthy();
  });

  it("autofocuses on a fresh mount, not on the card that returns after a held run (ticket 087)", () => {
    const view = render(<SceneEmptyState sourceId="src-1" />);
    expect(paletteProps.current?.autoFocus).toBe(true);
    runFromPopup();
    expect(screen.queryByTestId("palette-stub")).toBeNull();
    act(() => void vi.advanceTimersByTime(400));
    expect(screen.getByTestId("palette-stub")).toBeTruthy();
    expect(paletteProps.current?.autoFocus).toBe(false);

    // A fresh load (a new mount) still focuses the composer.
    view.unmount();
    render(<SceneEmptyState sourceId="src-1" />);
    expect(paletteProps.current?.autoFocus).toBe(true);
  });

  it("opening the palette again ends the hold", () => {
    jobsNow.current = [{ id: "j1", state: "running" }];
    render(<SceneEmptyState sourceId="src-1" />);
    runFromPopup();
    expect(screen.queryByTestId("palette-stub")).toBeNull();
    act(() => useCommandPaletteStore.getState().open());
    act(() => useCommandPaletteStore.getState().close());
    expect(screen.getByTestId("palette-stub")).toBeTruthy();
  });
});
