import {
  DEMO_TOUR_SEQUENCE_ID,
  DEMO_WIKIDATA_SOURCE,
  demoTourQueries,
  demoTourSequence,
  LEGACY_DEMO_TOUR_SEQUENCE_IDS,
  TOUR_GROUPING_ID_PREFIX,
  TOUR_LIVE_CONNECTOR_ID,
  type TourWikidataSource,
} from "./demoTour";

import { isGroupingQuery } from "@/entities/query/model/liveGrouping";
import type { QueryBlock, QuerySequence } from "@/entities/query/model/querySequence";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSequenceStore } from "@/entities/query/store/sequenceStore";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";

/**
 * The source the Scene already has for the live beat's connector, else the static build's client-side one. The
 * server build attaches Wikidata under an id the server minted (`SceneRoute.tsx`), and a
 * tour query naming `demo-wikidata` there would name a source the backend does not know.
 */
const sceneWikidataSource = (): TourWikidataSource => {
  for (const source of useSceneDataSourceStore.getState().attachedSources.values()) {
    if (source.connectorId === TOUR_LIVE_CONNECTOR_ID) {
      return { sourceId: source.sourceId, sourceName: source.sourceName };
    }
  }
  return DEMO_WIKIDATA_SOURCE;
};

/**
 * Add any tour query the store does not have yet, switched OFF.
 *
 * Idempotent by handle, and never touches an existing row: a tour query the
 * visitor switched on (or off) keeps their state, with one exception: a stored tour Grouping
 * line that still arranges or outlines is cleared of both. The tour's lines are frozen copies
 * now (they draw nothing, and a beat applies one to the live Group by), so a line an older build
 * stored would otherwise hold the Scene's look. Installed off because
 * `shouldRunRestorableQueryOnMount` skips `enabled === false`
 * (`restoreQueries.ts:19`), so this costs zero network. The player turns each
 * one on when its beat is entered.
 */
const ensureDemoTourQueries = (): void => {
  const namedStore = useNamedQueryStore.getState();
  for (const query of demoTourQueries(sceneWikidataSource())) {
    const stored = namedStore.byHandle(query.handle);
    if (!stored) {
      namedStore.upsert({ ...query, enabled: false });
      continue;
    }
    const drawsStill =
      stored.id.startsWith(TOUR_GROUPING_ID_PREFIX) &&
      isGroupingQuery(stored) &&
      (stored.producer.arrange || stored.producer.outline);
    if (drawsStill) {
      namedStore.upsert({ ...stored, producer: { ...stored.producer, arrange: false, outline: false } });
    }
  }
};

/**
 * A tour-authored block carries narration; a block the visitor captured never
 * does (`captureBlock` writes only id, label and enables). That is the line
 * between what an upgrade may replace and what it must keep.
 */
const isTourBeat = (block: QueryBlock): boolean => block.narration !== undefined;

/**
 * The current tour, with everything the visitor added to the stale copy carried
 * over:
 * - blocks they captured into it, each placed right after the beat it followed
 *   (blocks before the first beat stay first; blocks after a beat this version
 *   no longer ships go to the end);
 * - their own name for a beat (a stored `label`: the shipped tour sets none).
 */
const mergeIntoCurrentTour = (stale: QuerySequence): QuerySequence => {
  const current = demoTourSequence();
  const shippedIds = new Set(current.blocks.map((b) => b.id));

  const followers = new Map<string | null, QueryBlock[]>();
  const renamed = new Map<string, string>();
  let anchor: string | null = null;
  for (const block of stale.blocks) {
    if (isTourBeat(block)) {
      anchor = block.id;
      if (block.label !== undefined) renamed.set(block.id, block.label);
      continue;
    }
    followers.set(anchor, [...(followers.get(anchor) ?? []), block]);
  }

  const blocks: QueryBlock[] = [...(followers.get(null) ?? [])];
  for (const beat of current.blocks) {
    const label = renamed.get(beat.id);
    blocks.push(label === undefined ? beat : { ...beat, label });
    blocks.push(...(followers.get(beat.id) ?? []));
  }
  for (const [beatId, orphans] of followers) {
    if (beatId !== null && !shippedIds.has(beatId)) blocks.push(...orphans);
  }
  return { ...current, blocks };
};

/**
 * Replace a stale stored copy of the demo tour (one saved under a LEGACY id)
 * with the current tour. Returns whether anything changed.
 *
 * The static demo autosaves sequences to localStorage and restores them on
 * boot, so without this a returning visitor keeps the tour they last saw
 * forever. For anyone who met v1 that meant six tiles declaring the same query,
 * where scrubbing changed nothing: the owner's original complaint.
 *
 * - VERSIONED, not content-compared. Only ids in `LEGACY_DEMO_TOUR_SEQUENCE_IDS`
 *   are stale. A current-version tour the visitor edited (renamed a beat, used
 *   Update block on one) is theirs, and a content check would revert those
 *   edits on every boot.
 * - Never touches the visitor's own timelines, their queries, or blocks they
 *   captured into the old tour (see `mergeIntoCurrentTour`).
 * - Replaces IN PLACE through `replaceSequence`, so no other sequence loses its
 *   position or runtime stats. An active stale tour stays active under the new
 *   id; an inactive one does not steal focus.
 * - If the current tour is somehow already stored too, the stale copy loses its
 *   beats and survives only as a timeline of the visitor's own blocks, or goes
 *   entirely when it has none. Never two tours.
 */
export const upgradeStoredDemoTour = (): boolean => {
  const { sequences } = useSequenceStore.getState();
  const stale = sequences.filter((s) => LEGACY_DEMO_TOUR_SEQUENCE_IDS.includes(s.id));
  if (stale.length === 0) return false;

  // The new beats reference queries the old build never shipped.
  ensureDemoTourQueries();

  for (const copy of stale) {
    const currentStored = useSequenceStore
      .getState()
      .sequences.some((s) => s.id === DEMO_TOUR_SEQUENCE_ID);
    if (!currentStored) {
      useSequenceStore.getState().replaceSequence(copy.id, mergeIntoCurrentTour(copy));
      continue;
    }
    const visitorBlocks = copy.blocks.filter((b) => !isTourBeat(b));
    const wasActive = useSequenceStore.getState().activeSequenceId === copy.id;
    useSequenceStore
      .getState()
      .replaceSequence(copy.id, visitorBlocks.length > 0 ? { ...copy, blocks: visitorBlocks } : null);
    // A removed active copy would otherwise land on whichever sequence happens
    // to be first; the tour it stood for is the natural successor.
    if (wasActive && visitorBlocks.length === 0) {
      useSequenceStore.getState().setActiveSequenceId(DEMO_TOUR_SEQUENCE_ID);
    }
  }
  return true;
};

/**
 * Install the demo tour ADDITIVELY.
 *
 * The previous design delivered the tour by calling `hydrateWorkspace`, which
 * opens with `clearAll()` + `useNamedQueryStore.clear()` +
 * `resetTransientSceneState()` (`workspaceDoc.ts:208-210`). That destroyed the
 * visitor's source bindings and their entire query set, and it was blocker 2 of
 * the adversarial review. Nothing here clears anything.
 *
 * Idempotent by handle and by sequence id, so a second invitation click, a
 * StrictMode double-effect, or a re-entry cannot duplicate the tour. A stale
 * stored copy from an older build is upgraded first (`upgradeStoredDemoTour`).
 */
export const installDemoTour = (): void => {
  upgradeStoredDemoTour();
  ensureDemoTourQueries();

  const sequenceStore = useSequenceStore.getState();
  const already = sequenceStore.sequences.some((s) => s.id === DEMO_TOUR_SEQUENCE_ID);
  if (!already) {
    // First install: APPEND through `addSequence`. This used to go through
    // `setSequences`, whose reset of `statsByBlockId`/`failedHandlesByBlockId`
    // wiped the counts on every timeline the visitor already had. Activating
    // unpositions, which the runner immediately repositions onto beat 1.
    sequenceStore.addSequence(demoTourSequence(), { activate: true });
  } else if (sequenceStore.activeSequenceId !== DEMO_TOUR_SEQUENCE_ID) {
    // Redundant install (second invitation click, StrictMode double-effect,
    // re-entry): the sequence already exists, so only activate it. Calling
    // `setSequences` here would wipe `currentBlockIndex` and every sequence's
    // `statsByBlockId`/`failedHandlesByBlockId`, which this function's own
    // contract (ADDITIVE, never clears) forbids.
    sequenceStore.setActiveSequenceId(DEMO_TOUR_SEQUENCE_ID);
  }
};
