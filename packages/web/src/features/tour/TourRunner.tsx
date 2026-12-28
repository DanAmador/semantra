import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Joyride, type EventData, type Step, type TooltipRenderProps } from "react-joyride";

import { ensureSequenceSources } from "./ensureSequenceSources";
import { nextLatch } from "./model/tourGates";
import { panelForAnchor } from "./tourAnchorPanels";
import { anchorSelector, isAnchorOnScreen } from "./tourAnchors";
import { tourStepPlacement } from "./tourPlacement";
import { useTourStore } from "./tourStore";
import { TourTooltip } from "./ui/TourTooltip";
import {
  disabledStructuralCount,
  selectionKey,
  useTourSnapshot,
  visitorQueryCount,
  type StepBaseline,
} from "./useTourSnapshot";

import { sequenceUniverse } from "@/entities/query/model/querySequence";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { activeSequenceOf, useSequenceStore } from "@/entities/query/store/sequenceStore";
import { useSelectionStore } from "@/features/interaction/state/selectionStore";
import { SCENE_THEMES } from "@/features/scene/canvas/sceneTheme";
import { openPanel } from "@/features/scene/dock/panelCommands";
import { visitBlock } from "@/features/scene/sequence/visitBlock";
import { useThemeStore } from "@/shared/lib/theme/themeStore";
import { cancelAnimationFrame, requestAnimationFrame } from "@/shared/lib/timers";

/**
 * Visible copy, so no em dashes. Shown while a beat's queries are still running. Names no
 * source: a beat can be loading a bundled file, asking Wikidata, or both.
 */
const PENDING_LABEL = "Loading. This can take a moment.";

/**
 * How many animation frames a beat waits for its Panel's anchor to mount (about a second). A Panel
 * opened by the seam renders on a later frame, and a Panel in a folded Thin group a little later still.
 */
const ANCHOR_WAIT_FRAMES = 60;

/**
 * Joyride writes these into the buttons' `aria-label` and `title`. Its default
 * `last` is "Last", so the final button READ "Finish" (our tooltip's own text)
 * while announcing "Last". Every label is spelled out so none falls back.
 */
const TOUR_LOCALE = {
  back: "Back",
  close: "Close",
  last: "Finish",
  next: "Next",
  skip: "Skip",
};

/**
 * The gate baseline, sampled from the LIVE query set with the same functions the
 * live snapshot uses (see `disabledStructuralCount` for why that matters).
 *
 * Sampled twice per beat. At ENTRY, both counts; `structural` (the visitor's own
 * queries, outside the tour's universe) is final from here, because the beat's
 * reconcile cannot move it. At SETTLE, only `disabled` is re-sampled: the
 * reconcile does switch tour queries off, and that must not count as the
 * visitor's toggle. `selection` (for `node-inspected`) is entry-final like `structural`: the
 * reconcile does not touch the selection.
 */
const sampleBaseline = (universe: ReadonlySet<string>, settled: boolean): StepBaseline => {
  const queries = useNamedQueryStore.getState().queries;
  return {
    structural: visitorQueryCount(queries, universe),
    disabled: disabledStructuralCount(queries),
    settled,
    selection: selectionKey(useSelectionStore.getState().nodes),
  };
};

const NO_HANDLES: ReadonlySet<string> = new Set();

/**
 * MODULE SCOPE ON PURPOSE. Joyride renders `tooltipComponent` as a component
 * TYPE, so a new function identity is a new element type to React and remounts
 * the whole tooltip subtree. When this was memoized on `[gateLatched, pending]`
 * it therefore remounted at the exact moment those changed, which is the moment
 * Next becomes enabled, throwing keyboard focus off the button the visitor was
 * about to press. A stable identity that reads the store itself never remounts.
 */
const TourTooltipHost = (props: TooltipRenderProps) => {
  const gateLatched = useTourStore((s) => s.gateLatched);
  const reconciling = useTourStore((s) => s.reconciling);
  return (
    <TourTooltip
      {...props}
      gateSatisfied={gateLatched}
      pendingLabel={reconciling ? PENDING_LABEL : null}
    />
  );
};

/**
 * MOUNT POINT MATTERS. This lives in `SceneSurface`, a stable host, as a
 * SIBLING of the chrome zones and `SceneEmptyState`, never inside
 * `SceneEmptyState`. That component returns `null` as soon as the graph has
 * nodes, so mounting the runner there unmounted the tour at the exact instant
 * beat 1 succeeded. That was blocker 3 of the adversarial review.
 *
 * The runner never mutates the scene itself: every graph change goes through
 * `visitBlock` (and so `goToBlock`, which owns the supersede token).
 */
const TourRunner = () => {
  const status = useTourStore((s) => s.status);
  // The tooltip is a card (`bg-slate-900`); its arrow wears the same card in either theme (#131).
  const arrowColor = SCENE_THEMES[useThemeStore((s) => s.theme)].ramp[900];
  const stepIndex = useTourStore((s) => s.stepIndex);
  const gateLatched = useTourStore((s) => s.gateLatched);
  const baseline = useTourStore((s) => s.baseline);

  const sequences = useSequenceStore((s) => s.sequences);
  const activeSequenceId = useSequenceStore((s) => s.activeSequenceId);
  const sequence = useMemo(
    () => activeSequenceOf({ sequences, activeSequenceId }),
    [sequences, activeSequenceId],
  );

  const runToken = useRef(0);

  // The tour's own handles. Queries outside it are the visitor's material.
  const universe = useMemo(
    () => (sequence ? new Set(sequenceUniverse(sequence)) : NO_HANDLES),
    [sequence],
  );
  const snapshot = useTourSnapshot(baseline, universe);

  // A tour IS a sequence with copy attached, so only narrated blocks are beats.
  // An ordinary captured block in the same sequence is skipped, not shown blank.
  const beats = useMemo(
    () => (sequence?.blocks ?? []).filter((b) => b.narration !== undefined),
    [sequence],
  );
  const beat = beats[stepIndex];

  // Sample the baseline and reconcile the scene whenever the step changes.
  //
  // The deps are IDENTITY-STABLE KEYS, not the objects. `sequence` is rebuilt by
  // every sequence mutation, so depending on it re-fired this whole effect (a
  // network call plus a fresh gate baseline) on every appendBlock, rename,
  // recapture, move and delete, silently discarding whatever progress the
  // visitor had made toward the gate. Live state is read inside the body
  // instead, so an edit that does not change WHICH beat we are on is inert.
  useEffect(() => {
    if (status !== "running") return;

    const liveSequence = activeSequenceOf(useSequenceStore.getState());
    if (!liveSequence) return;
    const liveBeat = liveSequence.blocks.filter((b) => b.narration !== undefined)[stepIndex];
    if (!liveBeat) return;

    const token = ++runToken.current;

    // Entry sample. `structural` is final from here; `disabled` is a
    // placeholder until the beat settles (see `sampleBaseline`).
    const liveUniverse = new Set(sequenceUniverse(liveSequence));
    const entry = sampleBaseline(liveUniverse, false);
    useTourStore.getState().setBaseline(entry);

    const blockIndex = liveSequence.blocks.indexOf(liveBeat);
    useTourStore.getState().setReconciling(true);

    // Settled on BOTH paths. The reconcile is not throw-proof, and a rejection
    // with no handler left `reconciling` stuck true (the pending label never
    // cleared, Capture stayed disabled), never flipped `settled` so a
    // `block-settled` gate could never latch, and surfaced an unhandled
    // rejection in a project whose console budget is zero.
    const settle = () => {
      // F15: a superseded run must not clear a newer run's flag.
      if (token !== runToken.current) return;
      useTourStore.getState().setReconciling(false);
      // Re-sample only `disabled`: the scene is now exactly as this beat
      // declared it, so `query-toggled` measures only what the visitor switches
      // from here. `structural` keeps its ENTRY value, so an Expand made while
      // the beat was loading still counts.
      useTourStore
        .getState()
        .setBaseline({
          ...sampleBaseline(liveUniverse, true),
          structural: entry.structural,
          // Also the ENTRY value: a node picked while the beat loads is the visitor's, and counts.
          selection: entry.selection,
        });
    };
    // `visitBlock`, not a bare `goToBlock`: it also records the beat's failures
    // and stats, so a tile the visitor sat through never reads "not yet visited".
    // The sources come first: a beat that loads the bundled sample needs its data
    // read in this session (`ensureSequenceSources`), and that never throws.
    void ensureSequenceSources(liveSequence)
      .then(() => (token === runToken.current ? visitBlock(liveSequence, blockIndex) : undefined))
      .then(settle, settle);

    // Teardown invalidates the in-flight run. Without this, finish()/skip() and
    // step changes left the previous beat's reconcile free to land its `settled`
    // on the freshly reset baseline, handing the next beat a gate it never earned.
    return () => {
      runToken.current += 1;
    };
  }, [status, sequence?.id, beat?.id, stepIndex]);

  // Latch the gate once satisfied, and never release it within the step.
  useEffect(() => {
    if (status !== "running" || !beat) return;
    const next = nextLatch(gateLatched, beat.gate, snapshot);
    if (next !== gateLatched) useTourStore.getState().setLatched(next);
  }, [status, beat, gateLatched, snapshot]);

  // A beat whose anchor lives in a Panel opens that Panel first (spec R20), then looks the anchor up
  // on later frames: `anchorSeen` re-renders the steps once it has mounted. Gives up quietly after
  // `ANCHOR_WAIT_FRAMES`; the beat then plays centred, like any anchor that is not on screen.
  const [anchorSeen, setAnchorSeen] = useState(0);
  const beatAnchor = beat?.anchor;
  useEffect(() => {
    if (status !== "running") return;
    const panel = panelForAnchor(beatAnchor);
    if (!panel || !beatAnchor) return;
    openPanel(panel);
    let frames = 0;
    let handle = 0;
    const look = () => {
      if (isAnchorOnScreen(beatAnchor)) {
        setAnchorSeen((n) => n + 1);
        return;
      }
      if (++frames < ANCHOR_WAIT_FRAMES) handle = requestAnimationFrame(look);
    };
    handle = requestAnimationFrame(look);
    return () => cancelAnimationFrame(handle);
  }, [status, stepIndex, beat?.id, beatAnchor]);

  // Re-read when the beat changes and when it settles: the anchor's chrome can
  // appear with the beat's own material (the Timeline Panel waits for a query).
  const reconciling = useTourStore((s) => s.reconciling);
  const steps: Step[] = useMemo(
    () =>
      beats.map((b, index) => {
        // A beat whose anchor is not on screen plays centred (`isAnchorOnScreen`).
        // Only the current beat is checked: the others are not showing, and are
        // checked again when they are.
        const anchor =
          b.anchor !== undefined && (index !== stepIndex || isAnchorOnScreen(b.anchor))
            ? b.anchor
            : undefined;
        return {
          title: b.narration?.title ?? "",
          content: b.narration?.body ?? "",
          // Anchors resolve through `anchorSelector`, the single place that knows
          // the data attribute. No CSS selector is ever persisted in a block.
          target: anchor ? anchorSelector(anchor) : "body",
          // Every beat's tooltip stays fully inside the viewport, Skip included.
          ...tourStepPlacement(anchor),
          skipBeacon: true,
        };
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `reconciling` and `anchorSeen` are re-read triggers only (see above).
    [beats, stepIndex, reconciling, anchorSeen],
  );

  const stepCount = steps.length;

  // A running tour with nothing to show is a dead end: the runner renders null
  // while the store stays "running", so the tour is invisible AND un-skippable.
  // Reachable when the sequence is edited mid-tour. Ending it is the only exit,
  // and it must happen in an effect rather than during render.
  //
  // `abandon`, not `finish`. Losing the beats is something the DOCUMENT did, not
  // something the visitor did with the tour, and `finish` writes into the
  // persisted `completedTourIds`. Deleting a block would otherwise silently
  // record a completion that never happened and retire the invitation for good.
  useEffect(() => {
    if (status === "running" && (stepCount === 0 || !beat)) {
      useTourStore.getState().abandon();
    }
  }, [status, stepCount, beat]);

  const handleEvent = useCallback(
    (data: EventData) => {
      const tour = useTourStore.getState();

      if (data.action === "skip" || data.status === "skipped") {
        tour.skip();
        return;
      }
      if (data.status === "finished") {
        tour.finish();
        return;
      }
      // ESC. Joyride's `close()` emits `step:after` with action "close" and
      // ADVANCES, so this used to fall through to `advance()` and walk the
      // visitor straight past a gate the tooltip was visibly refusing to let
      // them pass. `dismissKeyAction: false` below is the primary fix; this
      // branch is the belt so a future default change cannot resurrect it.
      // Ending the tour, not advancing, is what a dismiss key should mean.
      if (data.action === "close") {
        tour.skip();
        return;
      }
      if (data.type !== "step:after") return;

      if (data.action === "prev") {
        tour.back();
        return;
      }
      // `advance()` has no upper bound by design: the store cannot import
      // sequence data, so bounding the tour is the runner's job. Without this,
      // Next on the final beat walked past the end into a blank step.
      if (data.index >= stepCount - 1) {
        tour.finish();
        return;
      }
      tour.advance();
    },
    [stepCount],
  );

  if (status !== "running" || !beat || stepCount === 0) return null;

  return (
    <Joyride
      run
      continuous
      stepIndex={stepIndex}
      steps={steps}
      onEvent={handleEvent}
      locale={TOUR_LOCALE}
      tooltipComponent={TourTooltipHost}
      options={{
        // Clicking the backdrop must not end a tour that is waiting on a gate.
        overlayClickAction: false,
        // ESC defaults to 'close', which advances the step. A gated beat must
        // not be walkable by keyboard, so the dismiss key is disabled outright.
        dismissKeyAction: false,
        // Spotlight clicks pass through: several beats are gated on the visitor
        // interacting with the highlighted element.
        blockTargetInteraction: false,
        // Joyride traps Tab inside the tooltip by default, which makes every
        // gated beat a keyboard dead end: a keyboard-only visitor can never
        // reach the spotlit target, so `edge-hovered`, `material-added` and
        // `query-toggled` are all unsatisfiable and Skip is the only exit.
        disableFocusTrap: true,
        arrowColor,
        overlayColor: "rgba(0,0,0,0.55)",
        zIndex: 6000,
      }}
    />
  );
};

export default TourRunner;
