import { resolveEntityFromFetcher } from "./entityRef";
import { lookupExplanation } from "./lookupExplanation";
export { lookupExplanation } from "./lookupExplanation";
import { parseTriple } from "./parseTriple";
import { readPathVerb, type PathEnd, type PathVerbReading } from "./pathVerb";
import type { QueryTextContext } from "./queryTextTypes";
import { REMOTE_CONJUNCTION } from "./remoteQueryPrinter";

import {
  pathProposal,
  planFor,
  proposalForPlan,
  resolveRemoteHost,
  type RemoteHost,
} from "@/entities/query/lib/remoteHost";
import { LOOKUP_LIMIT_DEFAULT } from "@/entities/query/model/remoteQuery";
import type {
  NumericMatchOp,
  QueryProposal,
  RemoteOperation,
  ResolvedEntity,
  UnresolvedTerm,
} from "@/entities/query/model/remoteQuery";
import { clamp } from "@/shared/lib/math";

const MATCH_LIMIT_DEFAULT = 80;
const MATCH_LIMIT_MAX = 200;

/**
 * `find <type> where ...` and `find <entity>` share a prefix, so the match arm is
 * tested first: the lookup pattern is anchored and would otherwise swallow the
 * whole where-clause as one entity label.
 */
const MATCH_RE = /^find\s+(.+?)\s+where\s+(.+?)(?:\s+limit\s+(\d+))?$/i;
const LOOKUP_RE = /^find\s+(.+?)(?:\s+depth\s+([012]))?$/i;
/** `load within "a", "b" [hops 1|2] [depth N]`: the printer's own text for a load narrowed to roots. */
const LOAD_WITHIN_RE = /^load\s+within\s+((?:"(?:[^"\\]|\\.)*"\s*,\s*)*"(?:[^"\\]|\\.)*")(?:\s+hops\s+([12]))?(?:\s+depth\s+(\d+))?$/i;
const NUMERIC_FILTER_RE = /^(.+?)(>=|<=|=|>|<)(\d+)$/;

const CONJUNCTION_SPLIT_RE = new RegExp(`\\s+${REMOTE_CONJUNCTION.trim()}\\s+`, "i");
const splitConjunction = (text: string): string[] =>
  text.split(CONJUNCTION_SPLIT_RE).map((part) => part.trim()).filter(Boolean);

const unresolvedTerm = (role: UnresolvedTerm["role"], text: string): UnresolvedTerm => ({ role, text });

/**
 * The attached source whose connector can actually run this operation: the active source
 * when capable, else the first capable one. See {@link resolveRemoteHost}.
 */
export const hostFor = (context: QueryTextContext, operation: RemoteOperation["kind"]): RemoteHost | null =>
  resolveRemoteHost(context.dataSources ?? [], operation, {
    activeSourceId: context.activeSourceId,
  });

/**
 * A printed `Label (Id)` ref pins that exact id, confirmed via the connector, never invented.
 * Anything else falls back to resolving the whole text as a label.
 */
const resolveEntity = async (
  host: RemoteHost,
  text: string,
  signal?: AbortSignal
): Promise<ResolvedEntity | undefined> => {
  const { resolveEntities } = host.connector;
  if (!resolveEntities) return undefined;
  // Searched in the bound source only (#262): a file's words never resolve in another file.
  return resolveEntityFromFetcher(
    (query) => resolveEntities({ query, sourceId: host.sourceId, ...(signal ? { signal } : {}) }),
    text,
  );
};

const resolveEndpoints = async (host: RemoteHost, text: string, signal?: AbortSignal) => {
  const terms = splitConjunction(text);
  const entities = await Promise.all(terms.map((term) => resolveEntity(host, term, signal)));
  return {
    resolved: entities.map((entity, index) => entity ?? { id: "", label: terms[index]! }),
    unresolved: terms.filter((_, index) => !entities[index]).map((term) => unresolvedTerm("entity", term)),
  };
};

const parseFilters = (clause: string) =>
  splitConjunction(clause).map((part) => {
    const numeric = NUMERIC_FILTER_RE.exec(part);
    if (numeric) {
      return { field: numeric[1]!.trim(), value: numeric[3]!, op: numeric[2] as NumericMatchOp };
    }
    const separator = part.indexOf(":");
    if (separator === -1) return { field: part, value: "" };
    return { field: part.slice(0, separator).trim(), value: part.slice(separator + 1).trim() };
  });

/**
 * Bind an operation to its host and build the validated {@link QueryProposal}. Shared by every
 * arm of `parseRemoteQuery` and `parseTriple` so a proposal always carries the printer's
 * canonical text, never a hand-rolled one.
 */
export const propose = (
  host: RemoteHost,
  operation: RemoteOperation,
  explanation: string,
  unresolved: UnresolvedTerm[]
): QueryProposal => proposalForPlan(planFor(host, operation), explanation, unresolved);

/** A path end as the plan names it: the drawn node it named, else the bound source's best hit. */
const resolvePathEnd = async (host: RemoteHost, end: PathEnd, signal?: AbortSignal) =>
  end.entity ? { resolved: [end.entity], unresolved: [] } : resolveEndpoints(host, end.text, signal);

const fetchPathProposal = async (
  reading: Extract<PathVerbReading, { kind: "fetch" }>,
  signal?: AbortSignal
): Promise<QueryProposal> => {
  const { host } = reading;
  const [sources, targets] = await Promise.all([
    resolvePathEnd(host, reading.from, signal),
    resolvePathEnd(host, reading.to, signal),
  ]);
  return pathProposal(
    host,
    { sources: sources.resolved, targets: targets.resolved, intent: reading.intent },
    undefined,
    [...sources.unresolved, ...targets.unresolved]
  );
};

/**
 * Lower one phrase to a validated {@link QueryProposal}. Returns `null` when the phrase isn't
 * remote grammar or no attached source can serve it; unresolvable terms come back on `unresolved`.
 */
export const parseRemoteQuery = async (
  text: string,
  context: QueryTextContext,
  options?: { signal?: AbortSignal }
): Promise<QueryProposal | null> => {
  const input = text.trim();
  const signal = options?.signal;
  // One path verb (#262): `path A to B` is the Scene's while the Scene draws a route between the
  // ends; with none (or an end not drawn) the bound source finds it. `fetch path` always asks.
  const pathReading = readPathVerb(input, context);
  if (pathReading?.kind === "scene") return null;
  if (pathReading?.kind === "fetch") return fetchPathProposal(pathReading, signal);

  const loadWithin = LOAD_WITHIN_RE.exec(input);
  if (loadWithin) {
    const host = hostFor(context, "load");
    if (!host) return null;
    const roots = (loadWithin[1]!.match(/"(?:[^"\\]|\\.)*"/g) ?? []).map((quoted) => JSON.parse(quoted) as string);
    const hops = loadWithin[2] ? (Number(loadWithin[2]) as 1 | 2) : undefined;
    const depth = loadWithin[3] !== undefined ? Number(loadWithin[3]) : undefined;
    return propose(
      host,
      {
        kind: "load",
        within: {
          roots,
          ...(hops === 2 ? { hops } : {}),
          ...(depth !== undefined ? { depth } : {}),
        },
      },
      `Bring ${roots.join(", ")}${depth === undefined ? " and everything inside" : depth === 0 ? "" : ` and ${depth} ${depth === 1 ? "level" : "levels"} below`} from ${host.sourceName}.`,
      []
    );
  }

  const match = MATCH_RE.exec(input);
  if (match) {
    const host = hostFor(context, "match");
    if (!host?.connector.resolveMatchTerms) return null;
    const typeText = match[1]!.trim();
    const resolution = await host.connector.resolveMatchTerms({
      type: typeText,
      filters: parseFilters(match[2]!),
      ...(signal ? { signal } : {}),
    });
    return propose(
      host,
      {
        kind: "match",
        type: resolution.type ?? { id: "", label: typeText },
        predicates: resolution.predicates,
        limit: clamp(Number(match[3] ?? MATCH_LIMIT_DEFAULT), 1, MATCH_LIMIT_MAX),
      },
      `Find ${resolution.type?.label ?? typeText} matching every filter, in ${host.sourceName}.`,
      resolution.unresolved
    );
  }

  // No `semantic` arm here on purpose: `semantic` authors a source-agnostic sink (owned by
  // parseCommandText) that fans out into per-source RemoteOperation.semantic internally.

  const lookup = LOOKUP_RE.exec(input);
  if (lookup) {
    const host = hostFor(context, "lookup");
    if (!host) return null;
    const entityText = lookup[1]!.trim();
    const entity = await resolveEntity(host, entityText, signal);
    const depth = Number(lookup[2] ?? 0) as 0 | 1 | 2;
    return propose(
      host,
      {
        kind: "lookup",
        entity: entity ?? { id: "", label: entityText },
        depth,
        direction: "both",
        limit: LOOKUP_LIMIT_DEFAULT,
      },
      lookupExplanation(entity?.label ?? entityText, depth, host.sourceName),
      entity ? [] : [unresolvedTerm("entity", entityText)]
    );
  }

  // Last in the cascade on purpose: the verb-anchored grammar above always wins
  // when it matches, so the triple parser only fires for verb-less,
  // property-bearing phrases (`human place of birth Berlin`, `? P19 Berlin`).
  const triple = await parseTriple(input, context, options);
  if (triple) return triple;

  return null;
};
