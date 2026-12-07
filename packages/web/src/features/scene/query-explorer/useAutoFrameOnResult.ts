import { useEffect, useRef } from "react";

import type { QueryResultRecord } from "@/entities/query/lib/queryResultRegistryStore";
import { queryResultRegistry } from "@/entities/query/lib/queryResultRegistryStore";
import { findQueryWhere } from "@/entities/query/lib/queryTree";
import { resultIdForNamedQuery, type NamedQuery } from "@/entities/query/model/namedQuery";
import { isSystemQuery } from "@/entities/query/model/queryOrigin";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { frameArrival, watchEmptyScene } from "@/features/scene/camera/arrivalFraming";
import { isBlockFramingActive, onBlockFramingStart } from "@/features/scene/camera/resultFraming";
import { cancelScheduled, schedule, type TimerHandle } from "@/shared/lib/deterministicClock";

/**
 * Frames every user query commit (task 09, F07: "results spill off-screen and
 * block changes land under panels"). Replaces the old whole-graph
 * `fitCameraToGraph()` gated on "grew from empty, camera not in manual mode":
 * that gate meant the default (manual) mode almost never framed, which is
 * exactly the bug.
 *
 * What the frame is for a given burst is `frameArrival`'s to say (#206). A
 * burst that arrives in an empty Scene gets Fit's frame of the graph at once,
 * kept until the layout settles. Into a Scene that already holds nodes it is
 * the result's own node ids, eased to after the settling wait, which is what
 * keeps a query's frame off the rest of the graph; and a Dataset that loads
 * there gets no frame at all once the person has moved the camera. This hook
 * gathers the burst and says what it is: whether the Scene was empty before
 * it (`watchEmptyScene`), whether all of it is Dataset loads, and whether any
 * of it is a result the Scene has not had before.
 */
const RESULT_COMMIT_DEBOUNCE_MS = 200;

/**
 * Which producer-result records represent a "user query commit" worth
 * auto-framing (fix round 1, findings 2 and 3).
 *
 * NOT the record's storage `kind`: a real remote-query commit whose payload
 * was entirely already on screen registers a `pipeline`-kind record (see
 * `runNamedQuery.ts` — its materializations claim is empty, so
 * `syncRemoteQueryResult`'s empty-claim guard, `namedQueryStore.ts:106`,
 * skips the follow-up `materialization`-kind registration). Filtering on
 * storage kind alone silently dropped exactly the "frame even when nothing
 * new was added" case the spec asks for. `record.provenance?.producerKind`
 * is stamped by every one of the THREE `registerProducerResult` call sites
 * and distinguishes what actually produced the record: `"remote"` and
 * `"compound"` are fetches; `"pipeline"` is a lens (highlight/dim/label —
 * its visual is its own action, not a fetch result) and `"sink"` is a
 * semantic-search score over nodes already in the scene (re-registered on
 * every candidate-id/param/status change, not just a commit) — neither
 * should ever move the camera.
 *
 * "Plus user origin": a `remote`/`compound` commit CAN be system-authored —
 * `loadAllControls.ts`'s demo bootstrap `load-all:` query is exactly this
 * (`origin: "system"`, `producer.kind: "remote"`) — and must not fight the
 * separate empty→populated `GraphAutoFit.tsx` auto-fit or otherwise hijack
 * the camera on a bootstrap the user didn't ask for. A query that can't be
 * resolved (a race, or a record whose owning query was since removed) is
 * treated as eligible: `provenance.producerKind` is already a specific
 * signal on its own.
 */
export const isFrameworthyRecord = (
  record: QueryResultRecord,
  resolveQuery: (resultId: string) => NamedQuery | undefined
): boolean => {
  const producerKind = record.provenance?.producerKind;
  if (producerKind !== "remote" && producerKind !== "compound") return false;
  const query = resolveQuery(record.resultId);
  if (query && isSystemQuery(query)) return false;
  return true;
};

const resolveQueryByResultId = (resultId: string): NamedQuery | undefined =>
  findQueryWhere(
    useNamedQueryStore.getState().queries,
    (query) => resultIdForNamedQuery(query) === resultId
  );

/**
 * A whole Dataset loading (#206): an import's `load`, or one a restored Scene
 * runs again. `frameArrival` leaves the camera where the person put it for
 * these, since what they bring is the size of the graph, not a thing the
 * person asked to be shown.
 */
const isDatasetLoad = (query: NamedQuery | undefined): boolean =>
  query?.producer.kind === "remote" &&
  query.producer.plan?.operation?.kind === "load" &&
  query.producer.plan.operation.within === undefined;

export const useAutoFrameOnResult = (): void => {
  const pendingRef = useRef<Set<string>>(new Set());
  // The result ids of the pending burst, and whether every record in it is a Dataset load.
  const pendingResultIdsRef = useRef<Set<string>>(new Set());
  const pendingAllLoadsRef = useRef(true);
  // Every result id a burst has been framed for (or left unframed) while its record stands.
  const knownResultIdsRef = useRef<Set<string>>(new Set());
  const lastSeenRef = useRef<QueryResultRecord | null>(null);
  const debounceTimerRef = useRef<TimerHandle | null>(null);
  const cancelFrameRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    lastSeenRef.current = queryResultRegistry.lastRegistered;
    const emptyScene = watchEmptyScene(() => debounceTimerRef.current !== null);

    const takePending = () => {
      const burst = {
        ids: pendingRef.current,
        resultIds: pendingResultIdsRef.current,
        datasetLoad: pendingAllLoadsRef.current,
      };
      pendingRef.current = new Set();
      pendingResultIdsRef.current = new Set();
      pendingAllLoadsRef.current = true;
      return burst;
    };

    const dropPending = () => {
      takePending();
      // The block that takes over frames what arrives, empty Scene or not.
      emptyScene.take();
      if (debounceTimerRef.current !== null) {
        cancelScheduled(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
    };

    const flush = () => {
      debounceTimerRef.current = null;
      const { ids, resultIds, datasetLoad } = takePending();
      const intoEmptyScene = emptyScene.take();
      if (ids.size === 0) return;
      // Defensive re-check: a block reconciliation may have started during
      // this debounce window. The primary guard is in `onNotify` below, which
      // stops ids from ever accumulating in the first place.
      if (isBlockFramingActive()) return;
      const known = knownResultIdsRef.current;
      const fresh = [...resultIds].some((resultId) => !known.has(resultId));
      for (const resultId of resultIds) known.add(resultId);
      // Null: nothing was asked, so whatever was pending stays this hook's to cancel.
      const cancel = frameArrival([...ids], { datasetLoad, intoEmptyScene, fresh });
      if (cancel) cancelFrameRef.current = cancel;
    };

    const onNotify = () => {
      // A result whose record is gone (its query was removed) is new again if
      // it returns. Checked on every notice, since a removal is one too.
      for (const resultId of knownResultIdsRef.current) {
        if (!queryResultRegistry.get(resultId)) knownResultIdsRef.current.delete(resultId);
      }
      const record = queryResultRegistry.lastRegistered;
      // remove()/clear() notify without registering; dedupe by reference so a
      // stale record can't re-trigger a frame.
      if (!record || record === lastSeenRef.current) return;
      lastSeenRef.current = record;
      if (!isFrameworthyRecord(record, resolveQueryByResultId)) return;
      // A `goToBlock` run owns framing for its whole reconciliation (fix
      // round 1, finding 4) — its own re-enable calls register records on
      // this exact seam, which used to accumulate here and fire a competing,
      // partial frame ~450ms after the block's own (larger, authoritative)
      // one. Drop rather than queue: nothing accumulated during this window
      // is worth flushing once the block finishes, since its frame already
      // covers it.
      if (isBlockFramingActive()) {
        dropPending();
        return;
      }
      for (const id of record.nodeIds) pendingRef.current.add(id);
      pendingResultIdsRef.current.add(record.resultId);
      if (!isDatasetLoad(resolveQueryByResultId(record.resultId))) pendingAllLoadsRef.current = false;
      if (debounceTimerRef.current !== null) cancelScheduled(debounceTimerRef.current);
      debounceTimerRef.current = schedule(flush, RESULT_COMMIT_DEBOUNCE_MS);
    };

    const unsubscribe = queryResultRegistry.subscribe(onNotify);
    // Fix round 2 minor: a commit debounce already pending when a block
    // starts must be dropped even if that block's own run never registers a
    // single frameworthy record (an empty block, or one whose queries were
    // all already enabled) — `onNotify`'s guard above only fires reactively
    // on the NEXT registration, which may never come.
    const unsubscribeBlockStart = onBlockFramingStart(dropPending);
    return () => {
      unsubscribe();
      unsubscribeBlockStart();
      emptyScene.stop();
      if (debounceTimerRef.current !== null) cancelScheduled(debounceTimerRef.current);
      cancelFrameRef.current?.();
    };
  }, []);
};
