import { generateUUID } from "@semantra/core";
import wdk from "wikibase-sdk/wikidata.org";

import { loadExpandRows } from "./wikidataConnector/expandBatch";
import {
  clampExpandDepth,
  MAX_EXPAND_DEPTH,
  MAX_EXPAND_EDGES,
  MAX_EXPAND_NODES,
  parseConnectorExpandText,
} from "./wikidataConnector/expandIntent";
import {
  parseWikidataEntityId,
  qidFromRow,
  resolvePathInstanceLabels,
  resolvePathLabels,
} from "./wikidataConnector/identity";
import { expandWikidataNode, wikidataNodeContextActions } from "./wikidataConnector/nodeActions";
import { parseWikidataPathSearchText } from "./wikidataConnector/pathIntent";
import {
  buildBfsPathPayload,
  buildExpandPayload,
  buildMatchPayload,
  buildMultiHopPayload,
  buildPayload,
  buildSeedPayload,
} from "./wikidataConnector/payload";
import { wikidataPathCore } from "./wikidataConnector/proposal";
import { applyWikidataProvenance, revertWikidataJob } from "./wikidataConnector/provenance";
import { compileWikidataExpand, compileWikidataMatch } from "./wikidataConnector/queryCompiler";
import {
  resolveWikidataMatchTerms,
  resolveWikidataTripleTerms,
  WIKIDATA_PROPERTY_PHRASES,
  WIKIDATA_PROPERTY_VOCABULARY,
} from "./wikidataConnector/queryResolver";
import { searchWikidataEntities, searchWikidataResolvedEntities } from "./wikidataConnector/search";
import {
  asString,
  DEFAULT_LIMIT,
  simplifyBindings,
  type ExpandDirection,
  type SparqlRow,
} from "./wikidataConnector/sparql";
import { wdqsFetch } from "./wikidataConnector/wdqsFetch";

import type { RawGraphPayload } from "@/entities/brain/model/graphologyBrain";
import type { BrainNodeAttributes } from "@/entities/brain/model/graphologyBrain.types";
import { useGraphStore } from "@/entities/brain/store";
import type { QueryCommand } from "@/entities/query/command/queryCommand";
import { lookupExplanation } from "@/entities/query/command/text/lookupExplanation";
import type {
  CommandCandidate,
  QueryTextContext,
} from "@/entities/query/command/text/queryTextTypes";
import { structuralCandidate } from "@/entities/query/command/text/structuralCandidate";
import { partitionPayloadIds } from "@/entities/query/lib/connectorSceneAdapter";
import { scoreAnchorSimilarity } from "@/entities/query/lib/embedding/anchorSink";
import { pathEndingText } from "@/entities/query/lib/pathEnding";
import { planFor, proposalForPlan, resolveRemoteHost } from "@/entities/query/lib/remoteHost";
import { wikidataClient } from "@/entities/query/lib/wikidataConnector/wikidataClient";
import {
  findWikidataPath,
  type PathResult,
} from "@/entities/query/lib/wikidataPathfinder";
import { scoreWikidataSimilarity } from "@/entities/query/lib/wikidataVectorClient";
import type {
  ConnectorCapability,
  ConnectorDefinition,
  ConnectorNodeRuntimeContext,
  NodeContextActionContext,
  SourceTarget,
  RemoteQueryExecOptions,
} from "@/entities/query/model/connector";
import {
  LOOKUP_LIMIT_DEFAULT,
  type RemoteOperation,
  type RemoteQueryPlan,
  type RemoteQueryResult,
} from "@/entities/query/model/remoteQuery";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { queryClient } from "@/shared/api/queryClient";
import { wikidataEntityMetaQueryKey } from "@/shared/api/queryKeys";
import type { RuntimeJobSpec } from "@/shared/jobs/jobRuntime";


/**
 * Connector-private fetch descriptor `executeRemoteQuery` lowers to internally.
 * Not exported, not part of `ConnectorDefinition`, never persisted; the only durable shape is `RemoteQueryPlan`.
 */
interface WikidataStructuralQuery {
  id: string;
  source: "wikidata:seed" | "wikidata:expand" | "wikidata:path";
  params: Record<string, unknown>;
}

interface WikidataStructuralResult {
  descriptor: WikidataStructuralQuery;
  payload: RawGraphPayload;
  answer?: string;
  inSceneIds: Set<string>;
  materializableIds: Set<string>;
}

/**
 * Parse a path query's source/target endpoints (array param preferred, singular fallback),
 * dropping non-QID values. Shared by the job label and the private fetch lowering so the
 * label can never drift from the endpoints actually traversed.
 */
const parseWikidataPathEndpoints = (
  params: WikidataStructuralQuery["params"]
): { sourceIds: string[]; targetIds: string[] } => {
  const resolve = (arrayValue: unknown, singularValue: unknown): string[] =>
    Array.isArray(arrayValue)
      ? (arrayValue as unknown[])
          .map((v) => parseWikidataEntityId(v))
          .filter((id): id is string => id !== null)
      : [parseWikidataEntityId(singularValue)].filter((id): id is string => id !== null);
  return {
    sourceIds: resolve(params.sourceEntityIds, params.sourceEntityId),
    targetIds: resolve(params.targetEntityIds, params.targetEntityId),
  };
};

/** A concise, multi-id-aware label for a Wikidata path job. */
const wikidataPathLabel = (sourceIds: string[], targetIds: string[]): string =>
  sourceIds.length === 1 && targetIds.length === 1
    ? `Path Wikidata ${sourceIds[0]} to ${targetIds[0]}`
    : `Path Wikidata {${sourceIds.length}} sources to {${targetIds.length}} targets`;

/**
 * The provenance run id for this execution: production threads it in as `options.runtimeJobId`;
 * the fallback (direct/test calls) reuses an existing `provenanceRunId` or mints a fresh id, so
 * the payload always carries a stable provenance stamp.
 */
const resolveRunId = (
  query: WikidataStructuralQuery,
  options?: RemoteQueryExecOptions
): string =>
  options?.runtimeJobId ??
  (query.params.provenanceRunId
    ? String(query.params.provenanceRunId)
    : generateUUID());

const WIKIDATA_CARD = {
  iconKey: "wikidata",
  typeLabel: "Wikidata",
  statusLabel: () => ({ label: "Live", badge: "Live" })
};

class WikidataConnector implements ConnectorDefinition {
  readonly id = "wikidata" as const;
  readonly label = "Wikidata";
  readonly materialization = "client-fetch" as const;
  readonly overviewTabKeys = ["triples", "stats"];
  readonly card = WIKIDATA_CARD;
  readonly createDefaults = {
    defaultName: "Wikidata",
    namePlaceholder: "Wikidata",
    descriptionPlaceholder: "Live Wikidata source. No backend project is created.",
    typeDescription: "Live public entity search and neighbor expansion.",
    connectorConfig: { provider: "wikidata" } as Record<string, unknown>,
  };

  readonly defaultSceneEntry = "seedPrompt" as const;
  readonly capabilities = new Set([
    "seed",
    "path",
    "search",
    // Embedding similarity over the public Wikidata vector DB, client-side (see {@link WikidataConnector.semanticSearch}).
    "semantic",
  ] as const) as ReadonlySet<ConnectorCapability>;
  readonly nodeDetailTabKeys = ["wikiSummary"];
  readonly nodeContextActions = wikidataNodeContextActions;

  /** The pivot vocabulary the palette threads to the pure `entityTermAtCaret` helper. */
  readonly propertyPhrases = WIKIDATA_PROPERTY_PHRASES;

  /** Canonical phrase→property vocabulary for connector-blind predicate-row dedup. */
  readonly propertyVocabulary = WIKIDATA_PROPERTY_VOCABULARY;

  searchEntities = searchWikidataEntities;

  /** The `birthplace` → P19 dictionary is Wikidata's, so it resolves here. */
  resolveMatchTerms = resolveWikidataMatchTerms;

  /** Verb-less triple resolution (property-pivot split) — same dictionary, pinned slot rule. */
  resolveTripleTerms = resolveWikidataTripleTerms;

  /**
   * Unified expand/collapse: the node menu fetches neighbors once, then hands off to the
   * generic transient collapse/expand toggle. "Already expanded" == a non-errored
   * `wikidata:expand:<QID>` query exists in the store, minted by {@link expandWikidataNode}.
   */
  readonly nodeExpand = {
    isExpanded: (node: BrainNodeAttributes, ctx?: ConnectorNodeRuntimeContext): boolean => {
      const entityId = parseWikidataEntityId(node.properties?.wikidataId);
      if (!entityId) return false;
      const store = useNamedQueryStore.getState();
      const query = store.queries.find((q) => q.id === `wikidata:expand:${entityId}`);
      if (!query) return false;
      // Node-menu expansion is a serial seed→expand compound; child queries own their
      // materializations, so reading only the parent status would look collapsed forever.
      const materializedNodeIds =
        query.producer.kind === "compound"
          ? query.producer.children.flatMap(
              (child) =>
                store.status[child.handle]?.materializations?.flatMap((m) =>
                  m.payload.nodes.map((materializedNode) => String(materializedNode.id))
                ) ?? []
            )
          :
              store.status[query.handle]?.materializations?.flatMap((m) =>
                m.payload.nodes.map((materializedNode) => String(materializedNode.id))
              ) ?? [];
      const graph = ctx?.brain?.graph ?? useGraphStore.getState().brain.graph;
      return (
        materializedNodeIds.length > 0 &&
        materializedNodeIds.every((id) => graph.hasNode(id))
      );
    },
    expand: (ctx: NodeContextActionContext): void => {
      void expandWikidataNode(ctx);
    },
  };

  /** Plan vocabulary for the remote grammar — `wbsearchentities` hits, cached. */
  resolveEntities = ({ query }: { query: string; signal?: AbortSignal }) =>
    searchWikidataResolvedEntities(query);

  /**
   * Hover-time metadata enrichment: resolves a node's label + description from one cached
   * `wbgetentities` call. Pure attribute enrichment, no NamedQuery or node/edge mutation.
   */
  async resolveNodeMetadata(
    nodeId: string,
    _opts: { signal?: AbortSignal }
  ): Promise<{ label?: string; description?: string } | undefined> {
    const qid = parseWikidataEntityId(nodeId);
    if (!qid) return undefined;
    // fetchQuery caches per-QID (staleTime: Infinity) so re-hovering never refetches.
    // fetchQuery injects its own AbortSignal; `opts.signal` gates use at the caller.
    return queryClient.fetchQuery({
      queryKey: wikidataEntityMetaQueryKey(qid),
      queryFn: ({ signal }) => wikidataClient.getEntityMeta(qid, { signal }),
      staleTime: Infinity,
    });
  }

  /**
   * The Wikidata embedding backend: scores in-scene QID nodes against query text via the
   * public vector DB (`scoreWikidataSimilarity`), client-side. Same scorer the path beam
   * uses, so one embedding strategy serves both sinks and pathfinding.
   */
  async semanticSearch(input: {
    target: SourceTarget;
    queryText: string;
    limit: number;
    nodeIds?: string[];
    anchorNodeId?: string;
    signal?: AbortSignal;
  }): Promise<{ matches: { nodeId: string; score: number }[] }> {
    // Map in-scene node ids (`<sourceId>:Q123`) → QID, keeping the reverse links so
    // a score on a QID fans back to every scene node carrying it.
    const nodeIdsByQid = new Map<string, string[]>();
    for (const nodeId of input.nodeIds ?? []) {
      const qid = parseWikidataEntityId(nodeId);
      if (!qid) continue;
      const ids = nodeIdsByQid.get(qid) ?? [];
      ids.push(nodeId);
      nodeIdsByQid.set(qid, ids);
    }
    if (nodeIdsByQid.size === 0) return { matches: [] };

    if (input.anchorNodeId) {
      const anchored = await scoreAnchorSimilarity({
        anchorNodeId: input.anchorNodeId,
        candidateNodeIds: input.nodeIds ?? [],
        ...(input.signal ? { signal: input.signal } : {}),
      });
      return anchored ?? { matches: [] };
    }

    const scores = await scoreWikidataSimilarity({
      query: input.queryText,
      ids: [...nodeIdsByQid.keys()],
      ...(input.signal ? { signal: input.signal } : {}),
    });

    const matches: { nodeId: string; score: number }[] = [];
    for (const { id, similarityScore } of scores) {
      for (const nodeId of nodeIdsByQid.get(id) ?? []) {
        matches.push({ nodeId, score: similarityScore });
      }
    }
    return { matches };
  }

  /**
   * Sync palette candidates for the `path` capability when both endpoints are already QIDs
   * (e.g. `Q42 to Q1339`), no network lookup needed. Name-based paths go through the async
   * {@link searchEntities} channel instead.
   */
  suggestCommands(input: string, ctx?: QueryTextContext): CommandCandidate[] {
    // A candidate carries a whole plan, and a plan names its source binding — so
    // without an attached Wikidata source there is nothing runnable to offer.
    const host = resolveRemoteHost(ctx?.dataSources ?? [], "lookup", {
      ...(ctx?.activeSourceId ? { activeSourceId: ctx.activeSourceId } : {}),
      connectorId: this.id,
    });
    if (!host) return [];
    const remoteCommand = (operation: RemoteOperation, explanation: string): QueryCommand => ({
      family: "remote",
      proposal: proposalForPlan(planFor(host, operation), explanation),
    });
    // `<QID> +N` — seed + expand to depth N. Bare QIDs resolve synchronously (no network);
    // name-based expands go through the async `searchEntities` channel instead.
    // Only lowered to seed+expand when the term is a connector-only QID not already a loaded
    // scene node; a trailing `+N` on a loaded node is left to the `neighbors` effector.
    const expand = parseConnectorExpandText(input);
    if (expand) {
      const entityId = parseWikidataEntityId(expand.term);
      const isLoadedNode = Boolean(
        entityId &&
          (ctx?.entities ?? []).some(
            (entity) => parseWikidataEntityId(entity.id) === entityId
          )
      );
      if (entityId && !isLoadedNode) {
        const capped = expand.capped;
        const label = capped
          ? `Expand ${entityId} +${expand.depth} (depth capped at ${MAX_EXPAND_DEPTH})`
          : `Expand ${entityId} +${expand.depth}`;
        return [
          structuralCandidate({
            sourceText: input,
            variantId: `wikidata-expand:${entityId}:${expand.depth}`,
            label,
            hint: `Seed and expand Wikidata entity ${entityId} to depth ${expand.depth}`,
            // `<QID> +N` is one `lookup` at depth N. A lookup always returns its
            // root, so the seed+expand union this used to mint is gone: the root
            // and its neighbors come back from a single operation.
            commands: [
              remoteCommand(
                {
                  kind: "lookup",
                  entity: { id: entityId, label: entityId },
                  depth: Math.min(expand.depth, MAX_EXPAND_DEPTH) as 0 | 1 | 2,
                  direction: "both",
                  limit: LOOKUP_LIMIT_DEFAULT,
                },
                // The shared lookup sentence (no "hop" jargon): the same depth-N plan, typed or
                // one-Enter, then carries the same name in the Queries panel.
                lookupExplanation(
                  entityId,
                  Math.min(expand.depth, MAX_EXPAND_DEPTH) as 0 | 1 | 2,
                  host.sourceName
                )
              ),
            ],
            chips: [
              { kind: "action", label: `+${expand.depth}` },
              { kind: "source", label: entityId },
            ],
            diagnostics: capped
              ? [
                  {
                    severity: "warning",
                    message: `Depth +${expand.depth} exceeds the +${MAX_EXPAND_DEPTH} cap; expanding to +${expand.depth} may fetch a large frontier.`,
                  },
                ]
              : [],
            confidence: capped ? 0.6 : 0.95,
          }),
        ];
      }
    }

    const parsed = parseWikidataPathSearchText(input);
    if (!parsed) return [];
    const left = parseWikidataEntityId(parsed.leftTerm);
    const right = parseWikidataEntityId(parsed.rightTerm);
    if (!left || !right) return [];
    const { intent } = parsed;
    // The operation, explanation, chips, variant id, and label are the shared
    // path-proposal core (see `wikidataPathCore`) — identical to the one the
    // async name-resolving `searchWikidataEntities` channel builds. Here the
    // endpoints are bare QIDs (label === id); only the QID-worded hint and the
    // structuralCandidate wrapping stay local to this channel.
    const core = wikidataPathCore(
      {
        left: { id: left, label: left },
        right: { id: right, label: right },
        ...(intent ? { intent } : {}),
      },
      host.sourceName
    );
    return [
      structuralCandidate({
        sourceText: input,
        variantId: core.variantId,
        label: core.label,
        hint: `Find path between Wikidata entities ${left} and ${right}`,
        commands: [remoteCommand(core.operation, core.explanation)],
        chips: core.chips,
        confidence: 0.99,
      }),
    ];
  }

  /** A node Wikidata owns carries a resolvable QID. */
  ownsNode(node: BrainNodeAttributes): boolean {
    return Boolean(parseWikidataEntityId(node.properties?.wikidataId));
  }

  /**
   * Stamp ref-counted provenance after a Wikidata run materializes. The run id is the
   * query's own descriptor id, stable across re-runs and shared with `revert`.
   */
  onMaterialize(result: RemoteQueryResult): void {
    applyWikidataProvenance(result.payload, result.descriptor.id);
  }

  /** Undo a Wikidata run by ref-counting its nodes/edges back out. */
  revert(runId: string): void {
    revertWikidataJob(runId);
  }

  /**
   * The connector-owned job descriptor: kind + label for the three trackable fetch sources,
   * reusing a caller-supplied `provenanceRunId` as the job id when present. Returns null for
   * load-all and malformed queries, so no job is minted for them.
   */
  describeRemoteJob(plan: RemoteQueryPlan): RuntimeJobSpec | null {
    const operation = plan.operation;
    if (operation.kind === "lookup") {
      const entityId = parseWikidataEntityId(operation.entity.id);
      if (!entityId) return null;
      return operation.depth === 0
        ? { kind: "wikidata:seed", label: `Seed Wikidata ${entityId}` }
        : { kind: "wikidata:expand", label: `Expand Wikidata ${entityId}` };
    }
    if (operation.kind === "path") {
      const sourceIds = operation.sources.map((entity) => entity.id);
      const targetIds = operation.targets.map((entity) => entity.id);
      return sourceIds.length > 0 && targetIds.length > 0
        ? { kind: "wikidata:path", label: wikidataPathLabel(sourceIds, targetIds) }
        : null;
    }
    // `load` re-materializes a saved graph, and `match`/`expand` are each one
    // bounded SPARQL round-trip — none of them is the long, cancellable fan-out
    // a job chip is for.
    return null;
  }

  supportsRemoteOperation(operation: RemoteOperation["kind"]): boolean {
    return operation === "lookup" || operation === "path" || operation === "match" || operation === "expand";
  }

  async executeRemoteQuery(plan: RemoteQueryPlan, options?: RemoteQueryExecOptions): Promise<RemoteQueryResult> {
    const operation = plan.operation;
    const target = { sourceId: plan.sourceId, connectorId: this.id, displayName: plan.sourceName, ref: {} };
    const lower = async (query: WikidataStructuralQuery): Promise<RemoteQueryResult> => {
      const result = await this.executeStructuralQuery(target, query, options);
      return { ...result, descriptor: { id: result.descriptor.id, plan } };
    };

    switch (operation.kind) {
      case "match": {
        const response = await wdqsFetch(wdk.sparqlQuery(compileWikidataMatch(operation)), {
          headers: { Accept: "application/sparql-results+json" },
          ...(options?.signal ? { signal: options.signal } : {}),
        });
        // The matched type rides along: every row satisfies `wdt:P31 wd:<type>`,
        // so the nodes are typed without a second round-trip.
        const payload = buildMatchPayload(
          simplifyBindings(await response.json()),
          "remote",
          plan.sourceId,
          operation.type.label,
          operation.predicates,
          operation.type.id
        );
        return { descriptor: { id: "remote", plan }, payload, ...partitionPayloadIds(payload) };
      }
      case "expand": {
        const response = await wdqsFetch(wdk.sparqlQuery(compileWikidataExpand(operation)), {
          headers: { Accept: "application/sparql-results+json" },
          ...(options?.signal ? { signal: options.signal } : {}),
        });
        const payload = buildExpandPayload(
          simplifyBindings(await response.json()),
          "remote",
          plan.sourceId,
          operation.anchor,
          operation.property,
          operation.direction
        );
        return { descriptor: { id: "remote", plan }, payload, ...partitionPayloadIds(payload) };
      }
      case "lookup": {
        // A lookup always returns its root: the expand payload assumes the center is
        // already in-scene, so the root fetch is part of the same operation, not a union.
        const root = await this.executeStructuralQuery(target, {
          id: "remote-root",
          source: "wikidata:seed",
          params: { entityId: operation.entity.id, label: operation.entity.label },
        }, options);
        if (operation.depth === 0) {
          return {
            descriptor: { id: "remote", plan },
            payload: root.payload,
            ...partitionPayloadIds(root.payload),
          };
        }
        const expansion = await this.executeStructuralQuery(target, {
          id: "remote",
          source: "wikidata:expand",
          params: {
            entityId: operation.entity.id,
            depth: operation.depth,
            direction: operation.direction,
            limit: operation.limit,
          },
        }, options);
        const payload = {
          nodes: [...root.payload.nodes, ...expansion.payload.nodes],
          links: expansion.payload.links,
        };
        return { descriptor: { id: "remote", plan }, payload, ...partitionPayloadIds(payload) };
      }
      case "path":
        return lower({
          id: "remote",
          source: "wikidata:path",
          params: {
            sourceEntityIds: operation.sources.map((entity) => entity.id),
            targetEntityIds: operation.targets.map((entity) => entity.id),
            intent: operation.semantic?.intent,
            beamWidth: operation.semantic?.beamWidth,
          },
        });
      case "load":
      case "semantic":
        // Not in `supportsRemoteOperation`, so the grammar never routes these
        // here (a Wikidata Dataset has no whole graph to load: a saved Workspace
        // re-runs its queries). Reachable only by a hand-built plan — an exhaustive
        // arm rather than a default so adding an operation to the model breaks the
        // build here instead of failing at runtime.
        throw new Error(
          operation.kind === "load" && operation.within
            ? "This Dataset cannot load part of itself."
            : `Remote operation "${operation.kind}" is not executable on Wikidata.`,
        );
    }
  }

  /**
   * Private fetch core. `WikidataStructuralQuery` never leaves this file: nothing outside
   * calls it, it's absent from `ConnectorDefinition`, and it's never persisted.
   *
   * TODO(unified-query-language): fold these arms directly into `executeRemoteQuery` so
   * the source-string switch disappears entirely.
   */
  private async executeStructuralQuery(
    target: SourceTarget,
    query: WikidataStructuralQuery,
    options?: RemoteQueryExecOptions
  ): Promise<WikidataStructuralResult> {
    const sourceId = target.sourceId;
    if (query.source === "wikidata:seed") {
      const entityId = parseWikidataEntityId(query.params.entityId ?? query.params.nodeId);
      if (!entityId) {
        throw new Error("Wikidata seed query requires an entityId or nodeId QID.");
      }
      // Job-mint/finish is owned by the shared executor wrapper; `runId` is the provenance run id it threads in.
      const runId = resolveRunId(query, options);
      const payload = await buildSeedPayload(
        entityId,
        runId,
        sourceId,
        {
          label: asString(query.params.label),
          description: asString(query.params.description),
        },
        options?.signal
      );
      if (payload.nodes.length === 0) {
        throw new Error(`Wikidata entity ${entityId} not found.`);
      }
      return {
        descriptor: { ...query, params: { ...query.params, provenanceRunId: runId } },
        payload,
        ...partitionPayloadIds(payload),
      };
    }

    if (query.source === "wikidata:path") {
      // Resolve source/target ids (array param preferred, singular fallback) via
      // the shared helper `describeRuntimeJob` also uses, so the tracked job's
      // label can never drift from the endpoints BFS actually traverses.
      const { sourceIds, targetIds } = parseWikidataPathEndpoints(query.params);

      if (sourceIds.length === 0 || targetIds.length === 0) {
        throw new Error(
          "Wikidata path query requires at least one source and one target QID."
        );
      }

      // Job-mint/finish is owned by the shared executor wrapper; `runId` is the provenance run id it threads in.
      const runId = resolveRunId(query, options);
      {
        const endpoints =
          sourceIds.length === 1 && targetIds.length === 1
            ? `${sourceIds[0]} and ${targetIds[0]}`
            : `${sourceIds.length} source(s) and ${targetIds.length} target(s)`;
        const noPathMsg = pathEndingText("none", endpoints);
        let path: PathResult | null = null;
        {
          const intent = asString(query.params.intent);
          const search = await findWikidataPath(sourceIds, targetIds, {
            // Inject the embedding backend so the pathfinder stays connector-agnostic and testable.
            scoreSimilarity: scoreWikidataSimilarity,
            // The intent IS the mode: present means a semantically-guided search, absent means
            // a plain shortest path (`RemoteOperation.path` has no separate mode field).
            semanticMode: intent ? "beam" : "strict",
            intent,
            beamWidth:
              typeof query.params.beamWidth === "number"
                ? query.params.beamWidth
                : undefined,
            signal: options?.signal,
          });
          if (search.outcome === "budgetExceeded") {
            // A path may still exist beyond the bounds.
            throw new Error(pathEndingText("limit", endpoints));
          }
          if (search.outcome === "notFound") {
            throw new Error(noPathMsg);
          }
          path = search.path;
        }
        if (!path || path.nodes.length < 2) {
          throw new Error(noPathMsg);
        }
        // Independent resolvers (disjoint maps), run concurrently; the shared
        // requestScheduler bounds the combined fan-out.
        const [labels, instanceLabels] = await Promise.all([
          resolvePathLabels(
            [...path.nodes, ...path.edges.map((edge) => edge.prop)],
            options?.signal
          ),
          resolvePathInstanceLabels(path.nodes, options?.signal),
        ]);
        const payload = buildBfsPathPayload(path, labels, instanceLabels, sourceId, runId);
        return {
          descriptor: { ...query, params: { ...query.params, provenanceRunId: runId } },
          payload,
          ...partitionPayloadIds(payload),
        };
      }
    }

    if (query.source !== "wikidata:expand") {
      throw new Error(`Wikidata fetch source "" is not executable.`);
    }

    const entityId = parseWikidataEntityId(query.params.entityId ?? query.params.nodeId);
    if (!entityId) {
      throw new Error("Wikidata expand query requires an entityId or nodeId QID.");
    }

    // Job-mint/finish is owned by the shared executor wrapper; `runId` is the provenance run id it threads in.
    const runId = resolveRunId(query, options);
    const limit = Number(query.params.limit ?? DEFAULT_LIMIT);
    const direction: ExpandDirection =
      query.params.direction === "out" || query.params.direction === "in"
        ? query.params.direction
        : "both";
    // Honest depth-N expand via iterative deepening. Each hop fires `loadExpandRows` for the
    // whole frontier in one tick (batched by the loader's coalescer). `visited` stops a node
    // expanding twice; `seen` (capped at MAX_EXPAND_NODES) bounds emitted nodes so a hub can't
    // blow up at `+2`; `allRows` is separately capped at MAX_EXPAND_EDGES since shared-neighbor
    // rows aren't bounded by the node cap alone.
    const depth = clampExpandDepth(Number(query.params.depth ?? 1));
    {
      const allRows: SparqlRow[] = [];
      const visited = new Set<string>(); // QIDs already expanded (as a center)
      const seen = new Set<string>(); // neighbour QIDs accumulated into the payload — the node cap
      let frontier: string[] = [entityId];
      let capReached = false;

      for (let hop = 0; hop < depth && frontier.length > 0 && !capReached; hop++) {
        if (options?.signal?.aborted) {
          throw new DOMException("Wikidata expand aborted", "AbortError");
        }
        // Fire the whole frontier in one tick → the coalescer batches it.
        const rowsPerCenter = await Promise.all(
          frontier.map((qid) => loadExpandRows(qid, limit, direction))
        );
        for (const qid of frontier) visited.add(qid);

        const nextFrontier: string[] = [];
        rowsLoop: for (const rows of rowsPerCenter) {
          for (const row of rows) {
            // Check the edge cap before touching `seen`/`allRows`, so a QID is never admitted
            // to the node union without its row landing in `allRows` too.
            if (allRows.length >= MAX_EXPAND_EDGES) {
              capReached = true;
              break rowsLoop;
            }
            const neighborQid = qidFromRow(row, "neighbor");
            if (!neighborQid) continue;
            if (!seen.has(neighborQid)) {
              // Bound the emitted node union; rows for already-emitted nodes still land so
              // per-center links (incl. back-edges) stay complete.
              if (seen.size >= MAX_EXPAND_NODES) {
                capReached = true;
                continue;
              }
              seen.add(neighborQid);
              if (!visited.has(neighborQid)) nextFrontier.push(neighborQid);
            }
            allRows.push(row);
          }
        }
        frontier = nextFrontier;
      }

      const payload =
        depth === 1
          ? buildPayload(allRows, entityId, runId, sourceId)
          : buildMultiHopPayload(allRows, runId, sourceId);
      if (payload.nodes.length === 0) {
        throw new Error(`No neighbors found for entity ${entityId}.`);
      }

      return {
        descriptor: {
          ...query,
          params: { ...query.params, provenanceRunId: runId },
        },
        payload,
        ...partitionPayloadIds(payload),
      };
    }
  }
}

export const wikidataConnector = new WikidataConnector();
