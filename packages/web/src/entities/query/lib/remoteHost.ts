import {
  printRemoteQuery,
} from "@/entities/query/command/text/remoteQueryPrinter";
import { connectorRegistry, type ConnectorDefinition, type ConnectorId } from "@/entities/query/model/connector";
import type {
  QueryProposal,
  RemoteOperation,
  RemoteQueryPlan,
  ResolvedEntity,
  UnresolvedTerm,
} from "@/entities/query/model/remoteQuery";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";

/**
 * A source that can run a given remote operation. Both the grammar and scene
 * gestures resolve through here, so "which source runs this?" has one answer.
 */
export interface RemoteHost {
  connector: ConnectorDefinition;
  connectorId: ConnectorId;
  sourceId: string;
  sourceName: string;
}

/** The minimum a caller must know about a source to offer it as a host. */
export interface RemoteHostSource {
  sourceId: string;
  sourceName: string;
  connectorId?: string | undefined;
}

export interface ResolveRemoteHostOptions {
  /** The scene's active source. Preferred when it can serve the operation. */
  activeSourceId?: string | undefined;
  /** Restrict to one connector (a gesture that already knows its owner). */
  connectorId?: ConnectorId | undefined;
}

const hostFrom = (source: RemoteHostSource): RemoteHost | null => {
  if (!source.connectorId) return null;
  const connector = connectorRegistry.get(source.connectorId as ConnectorId);
  if (!connector) return null;
  return {
    connector,
    connectorId: connector.id,
    sourceId: source.sourceId,
    sourceName: source.sourceName,
  };
};

/**
 * The attached source that will run `operation`: active source if capable, else the
 * first capable one. Capability is asked of the connector, never matched by id, so
 * `find`/`load` reach the right connector without being named here.
 */
export const resolveRemoteHost = (
  sources: ReadonlyArray<RemoteHostSource>,
  operation: RemoteOperation["kind"],
  options: ResolveRemoteHostOptions = {}
): RemoteHost | null => {
  const eligible = (source: RemoteHostSource): RemoteHost | null => {
    const host = hostFrom(source);
    if (!host) return null;
    if (options.connectorId && host.connectorId !== options.connectorId) return null;
    if (!host.connector.supportsRemoteOperation(operation)) return null;
    return host;
  };

  if (options.activeSourceId) {
    const active = sources.find((source) => source.sourceId === options.activeSourceId);
    const host = active ? eligible(active) : null;
    if (host) return host;
  }
  for (const source of sources) {
    const host = eligible(source);
    if (host) return host;
  }
  return null;
};

/**
 * The attached set as host candidates. Scene gestures have no `QueryTextContext`
 * to read sources from, so this read lives here and both paths feed `resolveRemoteHost`.
 */
export const remoteHostSources = (): RemoteHostSource[] =>
  Array.from(useSceneDataSourceStore.getState().attachedSources.values()).map(
    (source) => ({
      sourceId: source.sourceId,
      sourceName: source.sourceName,
      connectorId: source.connectorId,
    })
  );

/**
 * The host for a source the caller already identified. Deliberately does not search
 * the attached set: this asks "can *this* source run it?", not "which source should
 * run this?" — needed for detached-source cases like quick-start cards.
 */
export const remoteHostForSource = (
  source: RemoteHostSource,
  operation: RemoteOperation["kind"]
): RemoteHost | null => {
  const binding = useSceneDataSourceStore.getState().attachedSources.get(source.sourceId);
  const host = hostFrom({
    ...source,
    sourceName: source.sourceName || binding?.sourceName || "",
  });
  // Capability is still asked of the connector, same as resolveRemoteHost.
  return host && host.connector.supportsRemoteOperation(operation) ? host : null;
};

/** Bind an operation to its host as a plan. */
export const planFor = (host: RemoteHost, operation: RemoteOperation): RemoteQueryPlan => ({
  kind: "remote",
  connectorId: host.connectorId,
  sourceId: host.sourceId,
  sourceName: host.sourceName,
  operation,
});

/**
 * A fully-resolved proposal for a plan built directly by a surface (click, drag, menu)
 * rather than parsed from text. Canonical text still comes from the printer, so a
 * gesture-authored query and a typed one print identically.
 */
export const proposalForPlan = (
  plan: RemoteQueryPlan,
  explanation: string,
  unresolved: UnresolvedTerm[] = []
): QueryProposal => ({
  canonicalText: printRemoteQuery(plan),
  plan,
  explanation,
  unresolved,
  warnings: [],
});

/**
 * The default name for a path query: `Source → Target`, naming the endpoints so a saved
 * query reads as the connection it draws (e.g. "William Shakespeare → Tokyo") instead of a
 * generic sentence that says nothing about the pair. Falls back to a source-scoped phrase
 * only when an endpoint has no resolvable label (e.g. a path still carrying unresolved terms).
 */
const defaultPathPhrase = (
  host: RemoteHost,
  endpoints: { sources: ResolvedEntity[]; targets: ResolvedEntity[] }
): string => {
  const name = (entities: ResolvedEntity[]): string =>
    entities.map((e) => e.label).filter(Boolean).join(", ");
  const from = name(endpoints.sources);
  const to = name(endpoints.targets);
  return from && to ? `${from} → ${to}` : `Trace a bounded connection through ${host.sourceName}.`;
};

/**
 * The proposal for a bounded-path query, built identically by every surface (quick-start
 * card, path composer, canvas menu, grammar). `intent` present enables beam search; the
 * `semantic` key is omitted rather than undefined when absent.
 */
export const pathProposal = (
  host: RemoteHost,
  endpoints: {
    sources: ResolvedEntity[];
    targets: ResolvedEntity[];
    intent?: string | undefined;
  },
  phrase = defaultPathPhrase(host, endpoints),
  unresolved: UnresolvedTerm[] = []
): QueryProposal =>
  proposalForPlan(
    planFor(host, {
      kind: "path",
      sources: endpoints.sources,
      targets: endpoints.targets,
      ...(endpoints.intent ? { semantic: { intent: endpoints.intent } } : {}),
    }),
    phrase,
    unresolved
  );
