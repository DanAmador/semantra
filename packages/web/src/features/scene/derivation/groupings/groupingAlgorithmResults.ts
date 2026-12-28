import { groupingAlgorithmRunner } from "./groupingAlgorithmRunner";
import { groupingAlgorithmTasks, type AlgorithmTaskOutput } from "./groupingAlgorithmTasks";
import type { GroupingGraphInput } from "./groupingGraphInput";

import { groupingQueries } from "@/entities/query/command/groupingCommands";
import type { Source } from "@/entities/query/model/derivedQuery";
import { groupingSpecKey, type GroupingAlgorithm } from "@/entities/query/model/grouping";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { errorMessage } from "@/shared/lib/errors";
import type { TaskRunner } from "@/shared/lib/offThread";
import { clearTimeout, setTimeout } from "@/shared/lib/timers";

/**
 * The Grouping algorithms' results (#126): Louvain, connected components and k-core, computed
 * on the grouping Worker (`groupingAlgorithmTasks.ts`) when a Grouping with that key is read,
 * and kept per brain, scope and algorithm.
 *
 * Membership is derived synchronously on read, and an algorithm is not, so a read never waits:
 * - before the first result there are no values (`values: null`): the Grouping shows no Groups;
 * - after a graph change the last result stands in (`current: false`) until the new one lands,
 *   so the Groups never blink out; nodes it never saw are in no Group meanwhile;
 * - a result lands, `onReady` listeners hear it, and the derivation reads again
 *   (`useActiveGroupings`, and the simulation for the Groups it lays out by). A listener is told
 *   whether a result landed or the algorithm failed; an older answer that a newer result already
 *   replaced changes nothing and is not announced.
 *
 * Louvain's result also carries the levels of its dendrogram (`rungs`), for a Group to fold into
 * its hub one level at a time (#044): they ride the same landing, so they are kept, carried over
 * and replaced exactly as the values are.
 *
 * A result is kept per topology version. A version bump that left the algorithm's graph as it
 * was (a property edit, a label enriched on hover) keeps the result as it is, without asking the
 * Worker again. A real change is recomputed once the graph has been still for `debounceMs`
 * (an import changes it once per row); the very first result is asked for at once. At most one
 * computation runs per algorithm and scope; a change meanwhile is computed after it.
 *
 * Where there is no Worker (tests, an old browser) the algorithm runs in this thread at once and
 * the read gets it, as `datasetPlaces.ts` does; nothing is announced then, since the reader
 * already has it.
 *
 * Scopes are kept least recently read first and at most `GROUPING_ALGORITHM_SCOPES` of them per
 * brain: a scope past that is dropped with its results, unless a Grouping line (on or off) uses
 * it or one of its computations is still running.
 */

/** The graph an algorithm reads, as it crosses to the Worker. */
export interface AlgorithmGraph {
  /** Node ids, sorted, so the same graph in any order gives the same result. */
  nodes: readonly string[];
  /** Links as index pairs into `nodes`, lower index first, sorted, each once; no self-links. */
  links: Int32Array;
}

const byCode = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** A Grouping scope as a read names it (`AlgorithmSubject.scopeKey`): "" for the whole graph. */
export const algorithmScopeKey = (scope: Source | undefined): string =>
  scope ? groupingSpecKey({ keys: [], scope }) : "";

/**
 * The nodes in scope (every node for `null`) and the links between them, as an algorithm reads
 * them: links taken undirected, a pair of nodes linked once however many links join them.
 */
export const algorithmGraphOf = (input: GroupingGraphInput, scope: ReadonlySet<string> | null): AlgorithmGraph => {
  const ids = new Set<string>();
  for (const node of input.nodes) {
    const id = String(node.id);
    if (!scope || scope.has(id)) ids.add(id);
  }
  const nodes = [...ids].sort(byCode);
  const indexOf = new Map(nodes.map((id, index) => [id, index]));
  const order = nodes.length;
  // Each pair packed into one number (exact up to about 90 million nodes), so a numeric sort
  // orders and dedupes them.
  const packed: number[] = [];
  for (const link of input.links) {
    const a = indexOf.get(String(link.source));
    const b = indexOf.get(String(link.target));
    if (a === undefined || b === undefined || a === b) continue;
    packed.push(a < b ? a * order + b : b * order + a);
  }
  const sorted = Float64Array.from(packed).sort();
  const pairs: number[] = [];
  for (let at = 0; at < sorted.length; at += 1) {
    const pair = sorted[at];
    if (at > 0 && pair === sorted[at - 1]) continue;
    pairs.push(Math.floor(pair / order), pair % order);
  }
  return { nodes, links: Int32Array.from(pairs) };
};

const sameGraph = (a: AlgorithmGraph, b: AlgorithmGraph): boolean => {
  if (a === b) return true;
  if (a.nodes.length !== b.nodes.length || a.links.length !== b.links.length) return false;
  for (let index = 0; index < a.nodes.length; index += 1) if (a.nodes[index] !== b.nodes[index]) return false;
  for (let index = 0; index < a.links.length; index += 1) if (a.links[index] !== b.links[index]) return false;
  return true;
};

/**
 * The levels of Louvain's dendrogram on one graph, for folding a Group one level at a time. They
 * come from the same landing as the read's `values`, and answer the same graph.
 */
export interface AlgorithmRungs {
  /** Node ids, sorted: the order every level is parallel to (`levels[n][i]` is node `nodes[i]`'s Group). */
  nodes: readonly string[];
  /** The kept levels, finest first; the last is the partition `values` is made from. */
  levels: readonly Int32Array[];
}

/** What a read names: whose graph, and which part of it. */
export interface AlgorithmSubject {
  /** The brain (its identity keys the results; its topology version dates them). */
  brain: { readonly topologyVersion: number };
  /** The Grouping's scope as a stable string; "" for the whole graph. */
  scopeKey: string;
  /** The scoped graph as it is now; called only when a check or a computation needs it. */
  graph: () => AlgorithmGraph;
}

export interface AlgorithmRead {
  /** Node id to its cluster (louvain, components) or core number (k-core); null before the first result. */
  values: ReadonlyMap<string, number> | null;
  /**
   * Louvain's dendrogram levels on the graph `values` answers; null before the first result,
   * and for components and k-core (and for a graph with no links), which have none.
   */
  rungs: AlgorithmRungs | null;
  /** Whether `values` answers the graph as it is now. */
  current: boolean;
  /** Why the algorithm failed on the graph as it is now, when it did. */
  error?: string;
  /** Changes whenever a result lands or fails for this algorithm and scope. */
  stamp: string;
}

/**
 * Hears a result come back from the grouping Worker: `landed` when it is the scope's new result,
 * false when the algorithm failed on the graph.
 */
export type GroupingAlgorithmReadyListener = (algorithm: GroupingAlgorithm, landed: boolean) => void;

interface Landed {
  /** The newest topology version these values answer. */
  version: number;
  graph: AlgorithmGraph;
  values: ReadonlyMap<string, number>;
  /** The dendrogram levels the values were made from; null when the algorithm has none. */
  rungs: AlgorithmRungs | null;
}

interface Entry {
  landed: Landed | null;
  /** The last failure; `onWorker` when the Worker failed it (it stopped, say), not the algorithm here. */
  failed: { version: number; message: string; onWorker: boolean } | null;
  running: { version: number } | null;
  waiting: { version: number; cancel: () => void } | null;
  /** A change came in while one ran: computed when it lands. */
  again: boolean;
  /** The topology version whose graph was last compared with the landed one. */
  checked: number;
  /** Changes on every landing and failure, never back to an earlier value: the read's stamp. */
  serial: number;
}

interface Scoped {
  graph: { version: number; graph: AlgorithmGraph } | null;
  entries: Map<GroupingAlgorithm, Entry>;
}

export interface GroupingAlgorithmResultsOptions {
  /** How long the graph must stay still before a changed graph is computed again. */
  debounceMs?: number;
  /** The timer, injectable for tests. */
  delay?: (run: () => void, ms: number) => () => void;
  /** How many scopes a brain keeps before the least recently read are dropped. */
  maxScopes?: number;
  /** The scopes the Grouping lines use now (`algorithmScopeKey`): never dropped. */
  liveScopes?: () => ReadonlySet<string>;
}

/** How long a changed graph must stay still before its Groups are computed again. */
export const GROUPING_ALGORITHM_DEBOUNCE_MS = 300;

/** How many scopes' results a brain keeps, besides those a Grouping line uses. */
export const GROUPING_ALGORITHM_SCOPES = 8;

const NO_LIVE_SCOPES: ReadonlySet<string> = new Set();

const realDelay = (run: () => void, ms: number) => {
  const handle = setTimeout(run, ms);
  return () => clearTimeout(handle);
};

export const createGroupingAlgorithmResults = (
  runner: TaskRunner<typeof groupingAlgorithmTasks>,
  {
    debounceMs = GROUPING_ALGORITHM_DEBOUNCE_MS,
    delay = realDelay,
    maxScopes = GROUPING_ALGORITHM_SCOPES,
    liveScopes = () => NO_LIVE_SCOPES,
  }: GroupingAlgorithmResultsOptions = {}
) => {
  // Each brain's scopes, least recently read first.
  const byBrain = new WeakMap<object, Map<string, Scoped>>();
  const listeners = new Set<GroupingAlgorithmReadyListener>();
  let revision = 0;
  // Shared by every entry, so a stamp is never reused, even by a scope dropped and read again.
  let serials = 0;

  /** Drops the least recently read scopes past `maxScopes`: never the one being read, one a line uses, or one computing. */
  const evict = (scopes: Map<string, Scoped>, reading: string) => {
    const live = liveScopes();
    for (const [scopeKey, scoped] of scopes) {
      if (scopes.size <= maxScopes) return;
      if (scopeKey === reading || live.has(scopeKey)) continue;
      const entries = [...scoped.entries.values()];
      if (entries.some((entry) => entry.running)) continue;
      for (const entry of entries) entry.waiting?.cancel();
      scopes.delete(scopeKey);
    }
  };

  const scopedFor = (subject: AlgorithmSubject): Scoped => {
    let scopes = byBrain.get(subject.brain);
    if (!scopes) {
      scopes = new Map();
      byBrain.set(subject.brain, scopes);
    }
    const scoped = scopes.get(subject.scopeKey) ?? { graph: null, entries: new Map() };
    // Read last, so it is the last to go.
    scopes.delete(subject.scopeKey);
    scopes.set(subject.scopeKey, scoped);
    if (scopes.size > maxScopes) evict(scopes, subject.scopeKey);
    return scoped;
  };

  const entryFor = (scoped: Scoped, algorithm: GroupingAlgorithm): Entry => {
    let entry = scoped.entries.get(algorithm);
    if (!entry) {
      entry = { landed: null, failed: null, running: null, waiting: null, again: false, checked: -1, serial: 0 };
      scoped.entries.set(algorithm, entry);
    }
    return entry;
  };

  /** The scoped graph at the brain's current version, built once per version and shared by the algorithms. */
  const graphNow = (scoped: Scoped, subject: AlgorithmSubject): { version: number; graph: AlgorithmGraph } => {
    const version = subject.brain.topologyVersion;
    if (scoped.graph?.version !== version) scoped.graph = { version, graph: subject.graph() };
    return scoped.graph;
  };

  const land = (entry: Entry, version: number, graph: AlgorithmGraph, output: AlgorithmTaskOutput) => {
    // An older answer never replaces a newer one.
    if (entry.landed && entry.landed.version > version) return false;
    const values = new Map<string, number>();
    graph.nodes.forEach((id, index) => {
      const value = output.clusters[index];
      if (value !== undefined && value >= 0) values.set(id, value);
    });
    const rungs = output.levels.length > 0 ? { nodes: graph.nodes, levels: output.levels } : null;
    entry.landed = { version, graph, values, rungs };
    // A version compared with the last result's graph is compared again with this one's.
    entry.checked = -1;
    if (entry.failed && entry.failed.version <= version) entry.failed = null;
    serials += 1;
    entry.serial = serials;
    return true;
  };

  const fail = (entry: Entry, version: number, error: unknown, onWorker: boolean) => {
    entry.failed = { version, message: errorMessage(error, "The algorithm stopped."), onWorker };
    serials += 1;
    entry.serial = serials;
  };

  const announce = (algorithm: GroupingAlgorithm, landed: boolean) => {
    revision += 1;
    for (const listener of [...listeners]) listener(algorithm, landed);
  };

  /** Whether the landed result still answers the graph as it is now (a change since was undone, or none). */
  const carryOver = (scoped: Scoped, entry: Entry, subject: AlgorithmSubject): boolean => {
    const version = subject.brain.topologyVersion;
    if (!entry.landed || entry.landed.version > version) return false;
    if (entry.landed.version === version) return true;
    if (entry.checked === version) return false;
    entry.checked = version;
    if (!sameGraph(graphNow(scoped, subject).graph, entry.landed.graph)) return false;
    entry.landed.version = version;
    return true;
  };

  const start = (scoped: Scoped, entry: Entry, subject: AlgorithmSubject, algorithm: GroupingAlgorithm) => {
    // A debounced or queued computation whose graph came back to the landed one has nothing to do.
    if (carryOver(scoped, entry, subject)) return;
    const { version, graph } = graphNow(scoped, subject);
    entry.running = { version };
    const input = { algorithm, order: graph.nodes.length, links: graph.links };
    void runner.run("runGroupingAlgorithm", input).then(
      (output) => {
        entry.running = null;
        // An older answer a newer result already replaced changes nothing: nobody is told.
        if (land(entry, version, graph, output)) announce(algorithm, true);
        if (entry.again) {
          entry.again = false;
          if (subject.brain.topologyVersion !== version) start(scoped, entry, subject, algorithm);
        }
      },
      (error: unknown) => {
        entry.running = null;
        entry.again = false;
        fail(entry, version, error, true);
        announce(algorithm, false);
      }
    );
  };

  /** Asks for the graph as it is now: here at once without a Worker, else first at once, then debounced. */
  const ask = (scoped: Scoped, entry: Entry, subject: AlgorithmSubject, algorithm: GroupingAlgorithm) => {
    const version = subject.brain.topologyVersion;
    if (!runner.offloads()) {
      const { graph } = graphNow(scoped, subject);
      try {
        const output = groupingAlgorithmTasks.runGroupingAlgorithm({
          algorithm,
          order: graph.nodes.length,
          links: graph.links,
        });
        land(entry, version, graph, output);
      } catch (error) {
        fail(entry, version, error, false);
      }
      return;
    }
    if (entry.running?.version === version || entry.waiting?.version === version) return;
    if (!entry.landed && !entry.running && !entry.waiting) {
      start(scoped, entry, subject, algorithm);
      return;
    }
    entry.waiting?.cancel();
    entry.waiting = {
      version,
      cancel: delay(() => {
        entry.waiting = null;
        if (entry.running) entry.again = true;
        else start(scoped, entry, subject, algorithm);
      }, debounceMs),
    };
  };

  /**
   * The algorithm's result for the subject's graph as it is now. With `start` (the default) a
   * missing or stale result is asked for; without it the read only looks (a menu's count).
   */
  const read = (
    subject: AlgorithmSubject,
    algorithm: GroupingAlgorithm,
    { start: startIt = true }: { start?: boolean } = {}
  ): AlgorithmRead => {
    const version = subject.brain.topologyVersion;
    const scoped = scopedFor(subject);
    const entry = entryFor(scoped, algorithm);
    // A new version whose graph is the landed one's: the result still answers it.
    carryOver(scoped, entry, subject);
    const isCurrent = () => entry.landed?.version === version;
    const failedNow = () => (entry.failed?.version === version ? entry.failed.message : undefined);
    // A Worker that stopped is not asked again: the runner runs here from then on, so a failure
    // it caused is tried once more, here.
    const retryHere = entry.failed?.version === version && entry.failed.onWorker && !runner.offloads();
    if (!isCurrent() && (failedNow() === undefined || retryHere) && startIt) ask(scoped, entry, subject, algorithm);
    const error = failedNow();
    return {
      values: entry.landed?.values ?? null,
      rungs: entry.landed?.rungs ?? null,
      current: isCurrent(),
      ...(error !== undefined ? { error } : {}),
      stamp: `${algorithm}#${entry.serial}`,
    };
  };

  /** The stamp a read would give now, without reading: whether a result landed since. */
  const stampOf = (subject: Pick<AlgorithmSubject, "brain" | "scopeKey">, algorithm: GroupingAlgorithm): string =>
    `${algorithm}#${byBrain.get(subject.brain)?.get(subject.scopeKey)?.entries.get(algorithm)?.serial ?? 0}`;

  return {
    read,
    stampOf,
    /** Bumps whenever a result lands or fails off the main thread, as `onReady` announces it. */
    revision: () => revision,
    /**
     * Called with the algorithm, and whether a result landed (false: it failed), when a result
     * comes back from off the main thread; returns the unsubscribe.
     */
    onReady: (listener: GroupingAlgorithmReadyListener): (() => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
};

export type GroupingAlgorithmResults = ReturnType<typeof createGroupingAlgorithmResults>;

/** The scopes the Grouping lines read, on or off: their results are never dropped. */
const liveGroupingScopeKeys = (): ReadonlySet<string> =>
  new Set(groupingQueries(useNamedQueryStore.getState().queries).map((line) => algorithmScopeKey(line.producer.scope)));

/** The app's one set of results, on the grouping Worker. */
export const groupingAlgorithmResults: GroupingAlgorithmResults = createGroupingAlgorithmResults(groupingAlgorithmRunner, {
  liveScopes: liveGroupingScopeKeys,
});

export const onGroupingAlgorithmReady = groupingAlgorithmResults.onReady;
export const groupingAlgorithmRevision = groupingAlgorithmResults.revision;
