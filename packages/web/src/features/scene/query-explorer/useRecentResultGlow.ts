import { useEffect, useRef } from "react";

import type { QueryResultRecord } from "@/entities/query/lib/queryResultRegistryStore";
import { queryResultRegistry } from "@/entities/query/lib/queryResultRegistryStore";
import { useRecentResultGlowStore } from "@/features/scene/derivation/recentResultGlowStore";

/**
 * Feeds the `system:new-result` glow from the producer-result choke point: each
 * register burst's landed node ids are unioned (debounced, like the auto-frame
 * and feedback-chip subscribers on the same seam) and marked on the glow store,
 * which the transient-query registry turns into a short-lived highlight (no
 * labels: a run can land hundreds of nodes).
 * Only materialization/generator records glow — a pipeline query's visual is the
 * query's own action.
 */
const GLOW_DEBOUNCE_MS = 200;

export const useRecentResultGlow = (): void => {
  const pendingRef = useRef<Set<string>>(new Set());
  const timerRef = useRef<number | null>(null);
  const lastSeenRef = useRef<QueryResultRecord | null>(null);

  useEffect(() => {
    lastSeenRef.current = queryResultRegistry.lastRegistered;

    const flush = () => {
      timerRef.current = null;
      const ids = pendingRef.current;
      pendingRef.current = new Set();
      if (ids.size > 0) useRecentResultGlowStore.getState().mark(ids);
    };

    const onNotify = () => {
      const record = queryResultRegistry.lastRegistered;
      // remove()/clear() notify without registering; dedupe by reference so a
      // stale record can't re-glow.
      if (!record || record === lastSeenRef.current) return;
      lastSeenRef.current = record;
      if (record.kind !== "materialization" && record.kind !== "generator") return;
      for (const id of record.nodeIds) pendingRef.current.add(id);
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(flush, GLOW_DEBOUNCE_MS);
    };

    const unsubscribe = queryResultRegistry.subscribe(onNotify);
    return () => {
      unsubscribe();
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    };
  }, []);
};
