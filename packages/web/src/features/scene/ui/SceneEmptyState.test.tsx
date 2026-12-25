// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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
import { SceneDatasetDropTarget } from "@/features/datasets/ui/SceneDatasetDropTarget";
import { useEmptySceneOfferSlot } from "@/features/scene/ui/emptySceneOfferSlot";
import { useSceneObstructionsStore } from "@/features/shell/obstructions/sceneObstructions";
import { DEMO_TOUR_SEQUENCE_ID } from "@/features/tour/demo/demoTour";
import { useTourStore } from "@/features/tour/tourStore";
import { installCommandPaletteDom } from "@/shared/test/commandPaletteDom";

installCommandPaletteDom();

const composer = () => screen.getByRole("textbox", { name: "Query composer" });
const queryComposer = () => screen.queryByRole("textbox", { name: "Query composer" });
const cardElement = () => composer().closest("section")!;
const list = () => document.querySelector("[cmdk-list]")!;

/**
 * Part 1, the pure layout helper (§3.2/EL-R3). Unit-tested directly per the
 * brief's "prefer a testable seam" guidance, so the decision doesn't depend on
 * mounting the graph store.
 */
describe("resolveEmptyStateLayout (UX5-M3, pure)", () => {
  it("returns null once nodes have materialized", () => {
    expect(resolveEmptyStateLayout(true)).toBeNull();
  });

  it("returns 'centered' while the scene is empty", () => {
    expect(resolveEmptyStateLayout(false)).toBe("centered");
  });
});

describe("SceneEmptyState first screen (ui-audit/325)", () => {
  beforeEach(() => {
    useGraphStore.setState({ brain: createGraphologyBrain() });
    useCommandPaletteStore.getState().close();
    useSceneObstructionsStore.setState({ obstructions: null });
    useTourStore.setState({ status: "idle", completedTourIds: [] });
  });

  afterEach(() => {
    cleanup();
    useEmptySceneOfferSlot.setState({ slot: null });
    useSceneObstructionsStore.setState({ obstructions: null });
    vi.restoreAllMocks();
  });

  it("keeps the suggestion list closed on first open and opens it once something is typed", () => {
    render(
      <>
        <SceneEmptyState sourceId="src-1" />
        <SceneDatasetDropTarget />
      </>,
    );

    const input = composer();
    act(() => input.focus());

    // Closed on first open even when focused.
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(list().closest("[inert]")).not.toBeNull();
    expect(list().closest('[aria-hidden="true"]')).not.toBeNull();
    expect(list().closest(".max-h-0")).not.toBeNull();

    // Opens once something is typed.
    fireEvent.change(input, { target: { value: "ada" } });
    expect(screen.getByRole("listbox", { name: "Suggestions" })).toBeTruthy();
    expect(list().closest("[inert]")).toBeNull();
    expect(list().closest("[aria-hidden]")).toBeNull();
    expect(list().closest(".max-h-0")).toBeNull();
  });

  it("lets Escape leave the empty search field while the suggestion list is closed", () => {
    render(
      <>
        <SceneEmptyState sourceId="src-1" />
        <SceneDatasetDropTarget />
      </>,
    );

    const input = composer();
    act(() => input.focus());
    expect(document.activeElement).toBe(input);
    expect(screen.queryByRole("listbox")).toBeNull();

    fireEvent.keyDown(input, { key: "Escape" });
    expect(document.activeElement).not.toBe(input);
  });

  it("shows one field, two examples, Import and the tour link and nothing else to press", () => {
    render(
      <>
        <SceneEmptyState sourceId="src-1" />
        <SceneDatasetDropTarget />
      </>,
    );

    const card = cardElement();
    expect(card.classList.contains("max-w-[34rem]")).toBe(true);

    // One field with the Wikidata placeholder and signal focus tone.
    const fields = within(card).getAllByRole("textbox");
    expect(fields).toHaveLength(1);
    expect(card.textContent).toContain("Search Wikidata, or type a command");
    expect(card.querySelector('[data-focus-tone="signal"]')).not.toBeNull();

    // Exactly two examples, Import, and the tour link — nothing else to press.
    const buttons = within(card).getAllByRole("button");
    expect(buttons).toHaveLength(4);
    expect(within(card).queryAllByRole("link")).toHaveLength(0);
    expect(within(card).getByRole("button", { name: /Map of math/ })).toBeTruthy();
    expect(within(card).getByRole("button", { name: "Try a code graph" })).toBeTruthy();
    expect(within(card).getByRole("button", { name: "Import a graph file" })).toBeTruthy();
    const tour = within(card).getByRole("button", { name: "Take the tour" });
    expect(tour).toBeTruthy();

    // Pressing the tour link starts the demo tour.
    fireEvent.click(tour);
    expect(useTourStore.getState().status).toBe("running");
    expect(useTourStore.getState().activeSequenceId).toBe(DEMO_TOUR_SEQUENCE_ID);
  });

  it("stays between the measured top and bottom chrome bars and scrolls inside itself", () => {
    useSceneObstructionsStore.setState({
      obstructions: { width: 1024, height: 768, top: 108, bottom: 712, rightDock: null },
    });
    render(<SceneEmptyState sourceId="src-1" />);

    const card = cardElement();
    const overlay = card.parentElement!;
    expect(overlay.style.top).toBe("108px");
    expect(overlay.style.bottom).toBe("56px");
    expect(card.classList.contains("max-h-full")).toBe(true);
    expect(card.classList.contains("overflow-y-auto")).toBe(true);
  });
});

describe("SceneEmptyState container (UX5-M3)", () => {
  beforeEach(() => {
    useGraphStore.setState({ brain: createGraphologyBrain() });
    useCommandPaletteStore.getState().close();
    useTourStore.setState({ status: "idle", completedTourIds: [] });
  });

  afterEach(() => {
    cleanup();
    useEmptySceneOfferSlot.setState({ slot: null });
    vi.restoreAllMocks();
  });

  it("renders the full centered overlay when the scene is empty", () => {
    render(<SceneEmptyState sourceId="src-1" />);
    expect(cardElement().getAttribute("data-empty-state-layout")).toBe("centered");
  });

  it("is one card: the field, then the import offer's slot, with no nested section", () => {
    render(
      <>
        <SceneEmptyState sourceId="src-1" />
        <SceneDatasetDropTarget />
      </>,
    );

    const card = cardElement();
    const slot = useEmptySceneOfferSlot.getState().slot;
    expect(slot?.hasAttribute("data-empty-scene-offer-slot")).toBe(true);
    expect(card.contains(slot)).toBe(true);
    expect(
      composer().compareDocumentPosition(slot!) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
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

    expect(queryComposer()).toBeNull();
  });
});

describe("SceneEmptyState layering and focus (#83, undo)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    useGraphStore.setState({ brain: createGraphologyBrain() });
    useCommandPaletteStore.getState().close();
    useTourStore.setState({ status: "idle", completedTourIds: [] });
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  // Share, the cheatsheet and the toolbar menus portal at z-50; the card must
  // stay under them (it used to sit at z-[5010] and cover them), while still
  // covering the scene chrome's zones root (z-10).
  it("sits over the scene chrome but under every portal", () => {
    render(<SceneEmptyState sourceId="src-1" />);
    const overlay = cardElement().parentElement!;
    const z = Number(/(?:^|\s)z-(\d+)(?:\s|$)/.exec(overlay.className)?.[1]);
    expect(z).toBeGreaterThan(10);
    expect(z).toBeLessThan(50);
  });

  it("autofocuses its prompt on a real first visit", () => {
    render(<SceneEmptyState sourceId="src-1" />);
    act(() => void vi.advanceTimersByTime(60));
    expect(document.activeElement).toBe(composer());
  });

  it("comes back without focus or old text after the scene empties again", () => {
    const brain = useGraphStore.getState().brain;
    render(<SceneEmptyState sourceId="src-1" />);
    fireEvent.change(composer(), { target: { value: "find Ada Lovelace" } });
    expect((composer() as HTMLTextAreaElement).value).toBe("find Ada Lovelace");

    // The command fills the scene, and the card yields.
    act(() => {
      brain.mutate.addNode("n1", { id: "n1", label: "N1", type: "Entity", active: true });
    });
    expect(queryComposer()).toBeNull();

    // An undo empties it again: the card returns, but must not grab the
    // keyboard (Shift+Cmd+Z would type into it instead of redoing).
    act(() => {
      brain.mutate.dropNode("n1");
    });
    act(() => void vi.advanceTimersByTime(100));
    expect(composer()).toBeTruthy();
    expect(document.activeElement).not.toBe(composer());
    expect((composer() as HTMLTextAreaElement).value).toBe("");
  });

  // Ticket 071: the box hosts the palette's own content, so it runs the pop-up's commands; it
  // yields while the pop-up is open, so two composers
  // never show at once, and comes back holding what was typed.
  it("yields while the pop-up is open, and keeps its text", () => {
    render(<SceneEmptyState sourceId="src-1" />);
    fireEvent.change(composer(), { target: { value: "group by folder" } });

    act(() => useCommandPaletteStore.getState().open());
    expect(queryComposer()).toBeNull();
    act(() => useCommandPaletteStore.getState().close());
    expect((composer() as HTMLTextAreaElement).value).toBe("group by folder");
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
    useCommandPaletteStore.getState().close();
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
    expect(queryComposer()).toBeNull();
  });

  it("comes back when the run's job fails and the Scene is still empty", () => {
    const view = render(<SceneEmptyState sourceId="src-1" />);
    jobsNow.current = [{ id: "j1", state: "running" }];
    runFromPopup();
    view.rerender(<SceneEmptyState sourceId="src-1" />);
    expect(queryComposer()).toBeNull();

    jobsNow.current = [{ id: "j1", state: "error" }];
    view.rerender(<SceneEmptyState sourceId="src-1" />);
    // Not at once: nodes may land a frame after "done".
    expect(queryComposer()).toBeNull();
    act(() => void vi.advanceTimersByTime(400));
    expect(composer()).toBeTruthy();
  });

  it("comes back after the grace when the run started no job at all", () => {
    render(<SceneEmptyState sourceId="src-1" />);
    runFromPopup();
    expect(queryComposer()).toBeNull();
    act(() => void vi.advanceTimersByTime(400));
    expect(composer()).toBeTruthy();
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
    expect(queryComposer()).toBeNull();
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
    expect(composer()).toBeTruthy();
  });

  it("does not hold the card for a run that closes the pop-up over a filled Scene", () => {
    const brain = useGraphStore.getState().brain;
    brain.mutate.addNode("n1", { id: "n1", label: "N1", type: "Entity", active: true });
    render(<SceneEmptyState sourceId="src-1" />);
    runFromPopup();
    act(() => {
      brain.mutate.dropNode("n1");
    });
    expect(composer()).toBeTruthy();
  });

  it("autofocuses on a fresh mount, not on the card that returns after a held run (ticket 087)", () => {
    const view = render(<SceneEmptyState sourceId="src-1" />);
    act(() => void vi.advanceTimersByTime(60));
    expect(document.activeElement).toBe(composer());
    runFromPopup();
    expect(queryComposer()).toBeNull();
    act(() => void vi.advanceTimersByTime(400));
    expect(composer()).toBeTruthy();
    expect(document.activeElement).not.toBe(composer());

    // A fresh load (a new mount) still focuses the composer.
    view.unmount();
    render(<SceneEmptyState sourceId="src-1" />);
    act(() => void vi.advanceTimersByTime(60));
    expect(document.activeElement).toBe(composer());
  });

  it("opening the palette again ends the hold", () => {
    jobsNow.current = [{ id: "j1", state: "running" }];
    render(<SceneEmptyState sourceId="src-1" />);
    runFromPopup();
    expect(queryComposer()).toBeNull();
    act(() => useCommandPaletteStore.getState().open());
    act(() => useCommandPaletteStore.getState().close());
    expect(composer()).toBeTruthy();
  });
});
