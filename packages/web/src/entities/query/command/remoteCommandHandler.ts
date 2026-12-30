import type { QueryCommandContext, RemoteCommand } from "./queryCommand";
import { handleTraversalCommand } from "./traversalCommandHandler";

import type { RawGraphPayload } from "@/entities/brain/model/graphologyBrain.types";
import { useGraphStore } from "@/entities/brain/store";
import { evictRemoteQueryCache } from "@/entities/query/lib/remoteQueryExecutor";
import { runNamedQuery } from "@/entities/query/lib/runNamedQuery";
import { userQueryLabelsDefault, type NamedQuery } from "@/entities/query/model/namedQuery";
import type { QueryProposal } from "@/entities/query/model/remoteQuery";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { writeAs } from "@/features/interaction/state/recordingFence";
import { fetchedPathQuery } from "@/features/scene/derivation/fetchedPath";

const hash = (input: string): string => {
  let value = 5381;
  for (const char of input) value = (value * 33) ^ char.charCodeAt(0);
  return (value >>> 0).toString(36);
};

/**
 * The deterministic NamedQuery id a resolved remote proposal materializes under.
 * The single definition; do not re-derive this elsewhere (e.g. `commitPathPlan`)
 * so a caller can always look its own run back up in the named query store.
 */
export const remoteQueryIdFor = (proposal: QueryProposal): string =>
  `remote:${proposal.plan.sourceId}:${hash(proposal.canonicalText)}`;

export const handleRemoteCommand = async (command: RemoteCommand, context: QueryCommandContext = {}): Promise<void> => {
  const { proposal } = command;
  if (proposal.unresolved.length > 0) throw new Error("Remote query has unresolved terms.");
  const id = remoteQueryIdFor(proposal);
  const store = useNamedQueryStore.getState();
  const existing = store.queries.find((query) => query.id === id);
  const producer: NamedQuery["producer"] = { kind: "remote", plan: proposal.plan };
  // #58: a fresh user fetch names what it brings in; a re-run keeps the user's `T` choice.
  const labelsEnabled = existing?.labelsEnabled ?? userQueryLabelsDefault(producer);
  const query: NamedQuery = {
    id,
    handle: existing?.handle ?? `remote${hash(id)}`,
    label: proposal.explanation,
    origin: "user",
    enabled: true,
    producer,
    ...(labelsEnabled === undefined ? {} : { labelsEnabled }),
  };
  writeAs(context.automatic)(() => store.upsert(query));
  if (command.rerun) evictRemoteQueryCache(proposal.plan);
  const run = await runNamedQuery(query, { brain: useGraphStore.getState().brain, sourceId: proposal.plan.sourceId });
  if (proposal.plan.operation.kind === "path") await holdFetchedRoute(id, run.payload);
};

/** The id of the path Query that holds a fetched route's look (#262), under its fetch's id. */
export const fetchedRouteQueryId = (remoteId: string): string => `${remoteId}:route`;

/**
 * One path verb (#262): a route a source found becomes the same path Query a Scene path is (#266's
 * `fetchedPathQuery`), every route node a stop in order, so its links light as the path, its stops
 * ring and the rest fades, and its Query row reads the route as a chain. Nested under the fetch,
 * which holds the nodes it brought in.
 */
const holdFetchedRoute = async (remoteId: string, payload: RawGraphPayload | undefined): Promise<void> => {
  const nodes = payload?.nodes ?? [];
  const nodeIds = nodes.map((node) => String(node.id));
  const name = (node: (typeof nodes)[number] | undefined) => String(node?.label ?? node?.id ?? "");
  const route = fetchedPathQuery(
    { nodeIds },
    { id: fetchedRouteQueryId(remoteId), label: `path ${name(nodes[0])} to ${name(nodes[nodes.length - 1])}` }
  );
  if (!route || route.producer.kind !== "pipeline") return;
  // The same command a Scene path runs: the Query and its highlight binding, in one place.
  await handleTraversalCommand({
    family: "traversal",
    kind: "applyEffect",
    id: route.id,
    parentId: remoteId,
    label: route.label ?? "path",
    source: route.producer.source,
    effectors: [],
    action: "highlight",
  });
};
