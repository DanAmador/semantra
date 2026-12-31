import { partitionPayloadIds } from "@/entities/query/lib/connectorSceneAdapter";
import { connectorRegistry } from "@/entities/query/model/connector";
import type { RemoteQueryDescriptor, RemoteQueryPlan, RemoteQueryResult } from "@/entities/query/model/remoteQuery";
import { queryClient } from "@/shared/api/queryClient";
import { jobRuntime } from "@/shared/jobs/jobRuntime";
import { errorMessage } from "@/shared/lib/errors";

type CachedRemoteResult = Omit<RemoteQueryResult, "inSceneIds" | "materializableIds">;

const remoteQueryKey = (plan: RemoteQueryPlan) =>
  ["remote-query", plan.connectorId, plan.sourceId, plan.operation] as const;

export const evictRemoteQueryCache = (plan: RemoteQueryPlan): void => {
  queryClient.removeQueries({ queryKey: remoteQueryKey(plan), exact: true });
};

export const executeRemoteQuery = async (
  descriptor: RemoteQueryDescriptor,
  options?: { signal?: AbortSignal }
): Promise<RemoteQueryResult> => {
  const connector = connectorRegistry.forId(descriptor.plan.connectorId);
  if (!connector.supportsRemoteOperation(descriptor.plan.operation.kind)) {
    throw new Error(`Connector ${descriptor.plan.connectorId} does not support ${descriptor.plan.operation.kind}.`);
  }
  const cached = await queryClient.fetchQuery<CachedRemoteResult>({
    queryKey: remoteQueryKey(descriptor.plan),
    queryFn: async () => {
      // Mints one LocalJob for trackable fetch work and finishes it on success/error.
      // Minting inside queryFn (not around fetchQuery) means a warm cache hit mints no job.
      const jobSpec = connector.describeRemoteJob?.(descriptor.plan) ?? null;
      const runtimeJobId = jobSpec
        ? jobRuntime.start({
            ...jobSpec,
            sourceId: descriptor.plan.sourceId,
            queryId: descriptor.id,
          })
        : undefined;
      try {
        const result = await connector.executeRemoteQuery(descriptor.plan, {
          ...options,
          runtimeJobId,
        });
        if (runtimeJobId) {
          jobRuntime.finish(runtimeJobId, {
            status: "succeeded",
            count: {
              nodesCount: result.payload.nodes.length,
              linksCount: result.payload.links.length,
            },
          });
        }
        const { inSceneIds: _inSceneIds, materializableIds: _materializableIds, ...serializable } = result;
        return serializable;
      } catch (error) {
        if (runtimeJobId) {
          jobRuntime.finish(runtimeJobId, {
            status: "failed",
            error: errorMessage(error, String(error)),
          });
        }
        throw error;
      }
    },
    staleTime: 30_000,
    // By default a fetch waits while the browser is offline. An imported source (the plugin's vault) is
    // read from this session, so it is drawn with no network too.
    networkMode: connector.materialization === "client-import" ? "always" : "online",
  });
  return {
    ...cached,
    descriptor,
    ...partitionPayloadIds(cached.payload),
  };
};
