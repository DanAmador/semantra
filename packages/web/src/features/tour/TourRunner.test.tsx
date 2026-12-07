// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ComponentType } from "react";

import type { QuerySequence } from "@/entities/query/model/querySequence";

// react-joyride is stubbed so this suite tests OUR wiring, not Joyride's
// positioning. The stub records the props it was handed and renders the
// supplied tooltip, which is the only way to observe the pending label.
interface JoyrideStubProps {
  run?: boolean;
  steps: {
    title?: unknown;
    content?: unknown;
    target?: unknown;
    placement?: unknown;
    floatingOptions?: { middleware?: { name?: string }[] };
  }[];
  stepIndex?: number;
  onEvent?: (data: Record<string, unknown>) => void;
  tooltipComponent?: ComponentType<Record<string, unknown>>;
  options?: Record<string, unknown>;
  locale?: Record<string, unknown>;
}
const joyride: { props?: JoyrideStubProps } = {};

const TOOLTIP_STUB = {
  step: { title: "t", content: "c" },
  index: 0,
  size: 2,
  isLastStep: false,
  continuous: true,
  backProps: {},
  primaryProps: {},
  skipProps: {},
  closeProps: {},
  tooltipProps: {},
};

vi.mock("react-joyride", () => ({
  Joyride: (props: JoyrideStubProps) => {
    joyride.props = props;
    if (!props.run) return null;
    const Tooltip = props.tooltipComponent;
    return (
      <div data-testid="joyride">
        <span data-testid="joyride-shape">{`${props.stepIndex}:${props.steps.length}`}</span>
        {Tooltip ? <Tooltip {...TOOLTIP_STUB} /> : null}
      </div>
    );
  },
}));

// Scene mutation only ever happens through goToBlock, so stubbing it is enough
// to keep the whole query/graph stack out of this suite.
const { goToBlock, scheduleBlockStatsCapture } = vi.hoisted(() => ({
  goToBlock: vi.fn(),
  scheduleBlockStatsCapture: vi.fn(),
}));
vi.mock("@/features/scene/sequence/sequencePlayer", () => ({ goToBlock }));
vi.mock("@/features/scene/sequence/blockStatsCapture", () => ({
  scheduleBlockStatsCapture,
  captureBlockStatsNow: vi.fn(),
}));

const { openPanel } = vi.hoisted(() => ({ openPanel: vi.fn() }));
vi.mock("@/features/scene/dock/panelCommands", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/features/scene/dock/panelCommands")>()),
  openPanel,
}));

import { byKind } from "@/entities/query/model/derivedQuery";
import type { NamedQuery } from "@/entities/query/model/namedQuery";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSequenceStore } from "@/entities/query/store/sequenceStore";
import { useSelectionStore } from "@/features/interaction/state/selectionStore";
import { useDockStore } from "@/features/scene/dock/dockStore";
import TourRunner from "./TourRunner";
import { anchorSelector } from "./tourAnchors";
import { useTourStore } from "./tourStore";

const SEQ: QuerySequence = {
  id: "seq-1",
  title: "Tour",
  blocks: [
    { id: "b1", enables: [], narration: { title: "One", body: "First." }, anchor: "canvas" },
    { id: "b2", enables: [], narration: { title: "Two", body: "Second." } },
    // A block with no narration is NOT a beat: sequences and tours are the same
    // document, so an ordinary captured block must not become a tooltip.
    { id: "b3", enables: [] },
  ],
};

// One beat, gated on the visitor switching a query off.
const GATED_SEQ: QuerySequence = {
  id: "seq-gated",
  title: "Gated",
  blocks: [
    {
      id: "g1",
      enables: [],
      narration: { title: "Toggle", body: "Switch a query off." },
      gate: "query-toggled",
    },
  ],
};

const query = (id: string, handle: string, extra: Partial<NamedQuery> = {}): NamedQuery => ({
  id,
  handle,
  producer: { kind: "pipeline", source: byKind("Person"), effectors: [] },
  ...extra,
});

const settled = () => ({ index: 0, superseded: false, missingHandles: [], failedHandles: [] });

/** Mounts a drawn element carrying the canvas anchor. jsdom draws nothing, so the size is stubbed. */
const mountCanvasAnchor = (): HTMLElement => {
  const element = document.createElement("div");
  element.setAttribute("data-tour-anchor", "canvas");
  element.getBoundingClientRect = () => new DOMRect(0, 0, 800, 600);
  document.body.append(element);
  return element;
};

describe("TourRunner", () => {
  beforeEach(() => {
    goToBlock.mockReset();
    goToBlock.mockResolvedValue(settled());
    openPanel.mockReset();
    scheduleBlockStatsCapture.mockReset();
    joyride.props = undefined;
    useNamedQueryStore.getState().clear();
    useSequenceStore.getState().setSequences([SEQ], "seq-1");
    useTourStore.setState({
      status: "idle",
      activeSequenceId: undefined,
      stepIndex: 0,
      gateLatched: false,
      baseline: { structural: 0, disabled: 0, settled: false },
      reconciling: false,
      completedTourIds: [],
    });
  });

  afterEach(() => {
    cleanup();
    document.querySelectorAll("[data-tour-anchor]").forEach((element) => element.remove());
  });

  it("renders nothing while idle", () => {
    render(<TourRunner />);
    expect(screen.queryByTestId("joyride")).toBeNull();
  });

  // The store deliberately leaves activeSequenceId set after a tour ends, so
  // gating on it instead of `status` would re-open the tour for a visitor who
  // already finished it.
  it("renders nothing when idle even with a stale activeSequenceId from a finished tour", () => {
    useTourStore.setState({ status: "idle", activeSequenceId: "seq-1", stepIndex: 0 });
    render(<TourRunner />);
    expect(screen.queryByTestId("joyride")).toBeNull();
    expect(goToBlock).not.toHaveBeenCalled();
  });

  it("builds one Joyride step per narrated block and reconciles on entry", async () => {
    act(() => useTourStore.getState().start("seq-1"));
    render(<TourRunner />);

    expect((await screen.findByTestId("joyride-shape")).textContent).toBe("0:2");
    await waitFor(() => expect(goToBlock).toHaveBeenCalledWith(SEQ, 0, expect.anything()));
  });

  it("commits the block index for the beat it is reconciling to", async () => {
    act(() => useTourStore.getState().start("seq-1"));
    render(<TourRunner />);

    await waitFor(() => expect(useSequenceStore.getState().currentBlockIndex).toBe(0));
  });

  // F15: the index used to be committed before the reconcile finished, so the
  // UI claimed the new beat while the scene was still loading.
  it("shows the pending label while a reconcile is in flight and clears it after", async () => {
    let resolveGo: (() => void) | undefined;
    goToBlock.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveGo = () => resolve(settled());
        }),
    );

    act(() => useTourStore.getState().start("seq-1"));
    render(<TourRunner />);

    const pending = await screen.findByText(/Loading\. This can take a moment/i);
    expect(pending).toBeTruthy();

    await act(async () => {
      resolveGo?.();
    });
    expect(screen.queryByText(/Loading\. This can take a moment/i)).toBeNull();
  });

  it("advances on step:after and steps back on prev", async () => {
    act(() => useTourStore.getState().start("seq-1"));
    render(<TourRunner />);
    await screen.findByTestId("joyride");

    await act(async () => {
      joyride.props?.onEvent?.({ type: "step:after", action: "next", index: 0, status: "running" });
    });
    expect(useTourStore.getState().stepIndex).toBe(1);

    await act(async () => {
      joyride.props?.onEvent?.({ type: "step:after", action: "prev", index: 1, status: "running" });
    });
    expect(useTourStore.getState().stepIndex).toBe(0);
  });

  // The store's advance() has no upper bound (it cannot import sequence data),
  // so stopping at the end is the runner's job. Without this, Next on the last
  // beat walked past the end into a blank step.
  it("finishes instead of advancing past the last beat", async () => {
    act(() => useTourStore.getState().start("seq-1"));
    render(<TourRunner />);
    await screen.findByTestId("joyride");

    act(() => useTourStore.setState({ stepIndex: 1 }));
    await act(async () => {
      joyride.props?.onEvent?.({ type: "step:after", action: "next", index: 1, status: "running" });
    });

    expect(useTourStore.getState().status).toBe("idle");
    expect(useTourStore.getState().stepIndex).toBe(0);
    expect(useTourStore.getState().completedTourIds).toContain("seq-1");
    expect(screen.queryByTestId("joyride")).toBeNull();
  });

  it("skips the tour when Joyride reports a skip", async () => {
    act(() => useTourStore.getState().start("seq-1"));
    render(<TourRunner />);
    await screen.findByTestId("joyride");

    await act(async () => {
      joyride.props?.onEvent?.({ type: "tour:end", action: "skip", index: 0, status: "skipped" });
    });

    expect(useTourStore.getState().status).toBe("idle");
    expect(screen.queryByTestId("joyride")).toBeNull();
  });

  it("targets the anchored beat by data attribute and centers an unanchored one", async () => {
    mountCanvasAnchor();
    act(() => useTourStore.getState().start("seq-1"));
    render(<TourRunner />);
    await screen.findByTestId("joyride");

    expect(joyride.props?.steps[0]?.target).toBe(anchorSelector("canvas"));
    expect(joyride.props?.steps[1]?.target).toBe("body");
  });

  // Controlled Joyride with a missing target shows nothing and never advances: the tour
  // just stops. Phones fold Share and Datasets into the View menu, so this is real.
  it("centres a beat whose anchor is not on screen, rather than stalling on it", async () => {
    act(() => useTourStore.getState().start("seq-1"));
    render(<TourRunner />);
    await screen.findByTestId("joyride");

    expect(joyride.props?.steps[0]?.target).toBe("body");
    expect(joyride.props?.steps[0]?.placement).toBe("center");
  });

  // Spec R20. The Panel is opened first; the anchor is looked up on a later frame, once it has mounted.
  describe("a beat whose anchor lives in a Panel", () => {
    const PANEL_SEQ: QuerySequence = {
      id: "seq-panel",
      title: "Panel",
      blocks: [{ id: "p1", enables: [], narration: { title: "Inspect", body: "Look." }, anchor: "inspector-panel" }],
    };
    const mountInspectorAnchor = (): HTMLElement => {
      const element = document.createElement("div");
      element.setAttribute("data-tour-anchor", "inspector-panel");
      element.getBoundingClientRect = () => new DOMRect(0, 0, 340, 600);
      document.body.append(element);
      return element;
    };

    beforeEach(() => {
      useSequenceStore.getState().setSequences([PANEL_SEQ], "seq-panel");
    });

    it("opens that Panel when the beat becomes current", async () => {
      act(() => useTourStore.getState().start("seq-panel"));
      render(<TourRunner />);
      await screen.findByTestId("joyride");
      expect(openPanel).toHaveBeenCalledWith("node-details");
    });

    it("targets the anchor on a later frame, once the Panel has mounted", async () => {
      act(() => useTourStore.getState().start("seq-panel"));
      render(<TourRunner />);
      await screen.findByTestId("joyride");
      expect(joyride.props?.steps[0]?.target).toBe("body");

      mountInspectorAnchor();
      await waitFor(() => expect(joyride.props?.steps[0]?.target).toBe(anchorSelector("inspector-panel")));
    });

    it("opens nothing for an anchor that needs no Panel", async () => {
      mountCanvasAnchor();
      useSequenceStore.getState().setSequences([SEQ], "seq-1");
      act(() => useTourStore.getState().start("seq-1"));
      render(<TourRunner />);
      await screen.findByTestId("joyride");
      expect(openPanel).not.toHaveBeenCalled();
    });
  });

  // The runner makes the Inspector visible itself and beats 1 to 4 invite clicking the Scene, so a
  // node selected BEFORE beat 5 must not pass its gate. Only a selection made or changed after entry.
  describe("the node-inspected gate", () => {
    const INSPECT_SEQ: QuerySequence = {
      id: "seq-inspect",
      title: "Inspect",
      blocks: [
        { id: "i1", enables: [], narration: { title: "Look", body: "Look closer." }, gate: "node-inspected" },
      ],
    };

    const pick = (...ids: string[]) =>
      act(() => useSelectionStore.getState().applyNodes(new Set(ids), "replace"));

    beforeEach(() => {
      useSequenceStore.getState().setSequences([INSPECT_SEQ], "seq-inspect");
      useDockStore.setState({ visiblePanelIds: ["node-details"] });
    });

    afterEach(() => {
      useSelectionStore.getState().clear("all");
      useDockStore.setState({ visiblePanelIds: [] });
    });

    const startAndSettle = async () => {
      act(() => useTourStore.getState().start("seq-inspect"));
      render(<TourRunner />);
      await screen.findByTestId("joyride");
      await waitFor(() => expect(useTourStore.getState().baseline.settled).toBe(true));
    };

    it("is not passed by a node that was selected before the beat began", async () => {
      pick("ada");
      await startAndSettle();
      expect(useTourStore.getState().gateLatched).toBe(false);
    });

    it("is passed by a different node selected after entry", async () => {
      pick("ada");
      await startAndSettle();
      pick("bob");
      await waitFor(() => expect(useTourStore.getState().gateLatched).toBe(true));
    });

    it("is passed by a node selected after entry when nothing was selected before", async () => {
      await startAndSettle();
      expect(useTourStore.getState().gateLatched).toBe(false);
      pick("ada");
      await waitFor(() => expect(useTourStore.getState().gateLatched).toBe(true));
    });
  });

  // A rejection used to leave `reconciling` stuck true (pending label forever,
  // Capture disabled forever), never flip `settled` so a `block-settled` gate
  // could never latch, and emit an unhandled rejection into a zero-console budget.
  it("settles the beat even when the reconcile rejects", async () => {
    goToBlock.mockRejectedValueOnce(new Error("wikidata unreachable"));

    act(() => useTourStore.getState().start("seq-1"));
    render(<TourRunner />);

    await waitFor(() => expect(useTourStore.getState().baseline.settled).toBe(true));
    expect(useTourStore.getState().reconciling).toBe(false);
    expect(screen.queryByText(/Loading\. This can take a moment/i)).toBeNull();
  });

  // ESC. Joyride's dismiss key defaults to 'close', and close() ADVANCES, so a
  // gated beat was walkable by keyboard. The option disables the key; the
  // handler branch is the belt in case a future default resurrects it.
  it("points the tooltip's arrow in the tooltip's own card colour, light or dark (#131)", async () => {
    const { useThemeStore } = await import("@/shared/lib/theme/themeStore");
    const { SCENE_THEMES } = await import("@/features/scene/canvas/sceneTheme");
    act(() => useTourStore.getState().start("seq-1"));
    act(() => useThemeStore.getState().setPreference("light"));
    render(<TourRunner />);
    await screen.findByTestId("joyride");
    expect(joyride.props?.options?.arrowColor).toBe(SCENE_THEMES.light.ramp[900]);
    act(() => useThemeStore.getState().setPreference("dark"));
    expect(joyride.props?.options?.arrowColor).toBe(SCENE_THEMES.dark.ramp[900]);
    act(() => useThemeStore.getState().setPreference("system"));
  });

  it("disables the ESC dismiss key and ends the tour if a close still arrives", async () => {
    act(() => useTourStore.getState().start("seq-1"));
    render(<TourRunner />);
    await screen.findByTestId("joyride");

    expect(joyride.props?.options?.dismissKeyAction).toBe(false);

    await act(async () => {
      joyride.props?.onEvent?.({ type: "step:after", action: "close", index: 0, status: "running" });
    });

    expect(useTourStore.getState().stepIndex).toBe(0);
    expect(useTourStore.getState().status).toBe("idle");
  });

  // Every sequence mutation rebuilds the blocks array. Depending on the objects
  // re-fired the reconcile (a network call) and re-sampled the gate baseline on
  // every rename, recapture, move and delete, discarding visitor progress.
  it("does not re-reconcile when the sequence is edited mid-beat", async () => {
    act(() => useTourStore.getState().start("seq-1"));
    render(<TourRunner />);
    await waitFor(() => expect(goToBlock).toHaveBeenCalledTimes(1));

    await act(async () => {
      useSequenceStore.getState().setBlockLabel("b1", "Renamed");
    });

    expect(goToBlock).toHaveBeenCalledTimes(1);
  });

  // IMPORTANT 1 regression. The step baseline used to count EVERY disabled row
  // while the live gate counts only serializable + user-authored + STRUCTURAL
  // ones. Comparing a subset against a superset means one disabled machinery row
  // present at step entry makes `query-toggled` permanently unsatisfiable, and
  // Next stays dead for the rest of the beat no matter what the visitor does.
  it("latches query-toggled even when a disabled non-structural row exists at step entry", async () => {
    const named = useNamedQueryStore.getState();
    // `kind-hide:` is serializable but maps to role "system-projection", so it
    // counts toward NEITHER side of the gate. Disabled, it used to inflate the
    // baseline to 1 while the live count could only ever start at 0.
    named.upsert(query("kind-hide:Person", "kindhideperson", { enabled: false }));
    named.upsert(query("q-structural", "seed"));
    useSequenceStore.getState().setSequences([GATED_SEQ], "seq-gated");

    act(() => useTourStore.getState().start("seq-gated"));
    render(<TourRunner />);

    await waitFor(() => expect(useTourStore.getState().baseline.settled).toBe(true));
    // The crux: the machinery row is invisible to the baseline.
    expect(useTourStore.getState().baseline.disabled).toBe(0);
    expect(useTourStore.getState().gateLatched).toBe(false);

    await act(async () => {
      useNamedQueryStore.getState().setEnabled("q-structural", false);
    });

    await waitFor(() => expect(useTourStore.getState().gateLatched).toBe(true));
  });

  // A running tour with no beat left (the sequence was edited out from under it)
  // used to render null forever: invisible and un-skippable.
  //
  // It ABANDONS rather than finishes. A document change is not something the
  // visitor did with the tour, so recording it in the persisted
  // `completedTourIds` would silently retire an invitation they never accepted.
  it("abandons a running tour whose beats have vanished, without recording it as taken", async () => {
    act(() => useTourStore.getState().start("seq-1"));
    render(<TourRunner />);
    await screen.findByTestId("joyride");

    await act(async () => {
      useSequenceStore.getState().setSequences([{ ...SEQ, blocks: [] }], "seq-1");
    });

    await waitFor(() => expect(useTourStore.getState().status).toBe("idle"));
    expect(useTourStore.getState().completedTourIds).not.toContain("seq-1");
  });

  // Joyride's default `locale.last` is "Last", which it writes into the primary
  // button's aria-label and title. Our tooltip renders the visible text
  // "Finish", so a screen reader announced "Last" for a button reading "Finish".
  it("names the final button Finish for assistive tech, matching its visible text", async () => {
    act(() => useTourStore.getState().start("seq-1"));
    render(<TourRunner />);
    await screen.findByTestId("joyride");

    expect(joyride.props?.locale?.last).toBe("Finish");
    expect(joyride.props?.locale?.next).toBe("Next");
    expect(joyride.props?.locale?.back).toBe("Back");
    expect(joyride.props?.locale?.skip).toBe("Skip");
  });

  // The live repro: the canvas beat rendered at x=-148 and Skip at x=-131.
  it("positions every beat through the viewport-safe placement", async () => {
    mountCanvasAnchor();
    act(() => useTourStore.getState().start("seq-1"));
    render(<TourRunner />);
    await screen.findByTestId("joyride");

    const [canvasBeat, centeredBeat] = joyride.props?.steps ?? [];
    expect(canvasBeat?.placement).toBe("left");
    expect(canvasBeat?.floatingOptions?.middleware?.map((m) => m.name)).toContain(
      "keepInViewport",
    );
    expect(centeredBeat?.placement).toBe("center");
  });

  // Requirement 4: a tile the visitor has sat through must show its counts.
  it("records the visited beat's stats and failures once it settles", async () => {
    goToBlock.mockResolvedValue({ ...settled(), failedHandles: ["missing"] });
    act(() => useTourStore.getState().start("seq-1"));
    render(<TourRunner />);

    await waitFor(() => expect(scheduleBlockStatsCapture).toHaveBeenCalled());
    expect(useSequenceStore.getState().failedHandlesByBlockId.b1).toEqual(["missing"]);
  });

  // The tour's arc now GROWS: a beat switches its own queries on. The baseline
  // used to be sampled before the reconcile, so the beat's own new query counted
  // as "material the visitor added" and `material-added` latched by itself.
  it("does not let a beat's own new queries satisfy its material-added gate", async () => {
    const GROW_SEQ: QuerySequence = {
      id: "seq-grow",
      title: "Grow",
      blocks: [
        {
          id: "grow-1",
          enables: ["beatquery"],
          narration: { title: "Expand", body: "Expand a node." },
          gate: "material-added",
        },
      ],
    };
    goToBlock.mockImplementation(async () => {
      // What the beat's reconcile does: turn its own query on.
      useNamedQueryStore.getState().upsert(query("q-beat", "beatquery"));
      return settled();
    });
    useSequenceStore.getState().setSequences([GROW_SEQ], "seq-grow");

    act(() => useTourStore.getState().start("seq-grow"));
    render(<TourRunner />);

    await waitFor(() => expect(useTourStore.getState().baseline.settled).toBe(true));
    // The beat's own query is inside the tour's universe, so it never counts.
    expect(useTourStore.getState().baseline.structural).toBe(0);
    expect(useTourStore.getState().gateLatched).toBe(false);

    // The visitor expands a node: one more structural query.
    await act(async () => {
      useNamedQueryStore.getState().upsert(query("q-visitor", "visitorexpand"));
    });
    await waitFor(() => expect(useTourStore.getState().gateLatched).toBe(true));
  });

  // Review M5. Beat 3's copy invites Expand at once, while "Asking Wikidata" may
  // still be showing. A settle-time baseline absorbed an Expand made during that
  // window, and Next stayed dead until a second one.
  it("counts an Expand the visitor makes while the beat is still loading", async () => {
    const GROW_SEQ: QuerySequence = {
      id: "seq-grow",
      title: "Grow",
      blocks: [
        {
          id: "grow-1",
          enables: ["beatquery"],
          narration: { title: "Expand", body: "Expand a node." },
          gate: "material-added",
        },
      ],
    };
    let finishReconcile: (() => void) | undefined;
    goToBlock.mockImplementation(
      () =>
        new Promise((resolve) => {
          useNamedQueryStore.getState().upsert(query("q-beat", "beatquery"));
          finishReconcile = () => resolve(settled());
        }),
    );
    useSequenceStore.getState().setSequences([GROW_SEQ], "seq-grow");

    act(() => useTourStore.getState().start("seq-grow"));
    render(<TourRunner />);
    await waitFor(() => expect(finishReconcile).toBeDefined());

    // Still loading, and the visitor already expanded something.
    await act(async () => {
      useNamedQueryStore.getState().upsert(query("q-visitor", "visitorexpand"));
    });
    await waitFor(() => expect(useTourStore.getState().gateLatched).toBe(true));

    // Settling must not take the earned gate back.
    await act(async () => finishReconcile?.());
    expect(useTourStore.getState().gateLatched).toBe(true);
    expect(useTourStore.getState().baseline.settled).toBe(true);
  });

  // Same failure, other direction: a pruning beat switches its own query OFF.
  it("does not let a beat's own pruning satisfy its query-toggled gate", async () => {
    useNamedQueryStore.getState().upsert(query("q-keep", "keep"));
    useNamedQueryStore.getState().upsert(query("q-prune", "prune"));
    goToBlock.mockImplementation(async () => {
      useNamedQueryStore.getState().setEnabled("q-prune", false);
      return settled();
    });
    useSequenceStore.getState().setSequences([GATED_SEQ], "seq-gated");

    act(() => useTourStore.getState().start("seq-gated"));
    render(<TourRunner />);

    await waitFor(() => expect(useTourStore.getState().baseline.settled).toBe(true));
    expect(useTourStore.getState().baseline.disabled).toBe(1);
    expect(useTourStore.getState().gateLatched).toBe(false);

    await act(async () => {
      useNamedQueryStore.getState().setEnabled("q-keep", false);
    });
    await waitFor(() => expect(useTourStore.getState().gateLatched).toBe(true));
  });
});
