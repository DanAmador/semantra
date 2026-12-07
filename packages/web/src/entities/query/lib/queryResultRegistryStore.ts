import type { Producer } from "@/entities/query/model/namedQuery";

/**
 * What produced a registry record — the NamedQuery producer kind, distinct from
 * the record's storage `kind`. Deliberately excludes scene membership, which is a
 * read-time join (`sinkMembership` in semanticQueryResults.ts), not a record property.
 */
export interface QueryResultProvenance {
  producerKind: Producer["kind"];
  sourceId?: string;
}

interface QueryResultRecordMeta {
  /**
   * The result's links (#234): a path's route, an edge pattern's matches, a fetch's links. Read
   * by `byQueryResult` with the nodes, so a query built on `@handle` keeps them. Absent: none.
   */
  edgeKeys?: ReadonlySet<string>;
  /** What produced this record; written only by `registerProducerResult`. */
  provenance?: QueryResultProvenance;
  /** Brain-revision stamp for future read-through recompute; unwritten for now. */
  revision?: number;
}

export type QueryResultRecord =
  | ({ kind: "pipeline"; resultId: string; nodeIds: ReadonlySet<string> } & QueryResultRecordMeta)
  | ({ kind: "generator"; resultId: string; sourceId: string; nodeIds: ReadonlySet<string>; scoreByNodeId?: Map<string, number> } & QueryResultRecordMeta)
  | ({ kind: "materialization"; resultId: string; sourceId: string; materializationId: string; nodeIds: ReadonlySet<string> } & QueryResultRecordMeta);

class QueryResultRegistry {
  private results = new Map<string, QueryResultRecord>();
  private listeners = new Set<() => void>();
  private lastRegisteredRecord: QueryResultRecord | null = null;
  private changes = 0;

  /** Counts every change to the stored results, so a cache can tell whether anything moved. */
  get revision(): number {
    return this.changes;
  }

  /**
   * The record the most recent `register()` wrote, for subscribers that need the
   * burst's payload (subscribe callbacks are payload-free). Untouched by
   * `remove()`/`clear()`, so consumers must dedupe by reference to skip
   * notifications that did not come from a fresh register.
   */
  get lastRegistered(): QueryResultRecord | null {
    return this.lastRegisteredRecord;
  }

  /**
   * Always replaces the prior record for `resultId`, including with an empty
   * `nodeIds` set — a compound that unions to 0 nodes must clear its stored record.
   * Do not add an "idempotent empty-replay" guard; it would defend nothing here.
   */
  register(record: QueryResultRecord) {
    this.results.set(record.resultId, record);
    this.lastRegisteredRecord = record;
    this.changes += 1;
    this.notify();
  }

  remove(resultId: string) {
    if (this.results.delete(resultId)) {
      this.changes += 1;
      this.notify();
    }
  }

  get(resultId: string): QueryResultRecord | undefined {
    return this.results.get(resultId);
  }

  clear() {
    this.results.clear();
    this.changes += 1;
    this.notify();
  }

  subscribe(listener: () => void) {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notify() {
    for (const listener of this.listeners) {
      listener();
    }
  }
}

export const queryResultRegistry = new QueryResultRegistry();

/**
 * The single write protocol for the result plane: every producer result enters
 * the registry through here, and this is the one place `provenance` gets stamped.
 * The caller owns the canonical `resultId`; this only attaches provenance and forwards.
 */
export const registerProducerResult = (
  record: QueryResultRecord,
  provenance?: QueryResultProvenance
): void => {
  queryResultRegistry.register(
    provenance ? { ...record, provenance } : record
  );
};

