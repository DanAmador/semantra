import { onlineManager } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";

import { executeRemoteQuery } from "./remoteQueryExecutor";

import "@/entities/query/lib/connectors";
import { connectorRegistry } from "@/entities/query/model/connector";
import { queryClient } from "@/shared/api/queryClient";

const plan = {
  kind: "remote" as const,
  connectorId: "imported" as const,
  sourceId: "source-1",
  sourceName: "Source",
  operation: { kind: "load" as const },
};

describe("executeRemoteQuery", () => {
  afterEach(() => vi.restoreAllMocks());

  it("routes through declared connector and preserves caller identity", async () => {
    const execute = vi.fn().mockResolvedValue({
      descriptor: { id: "old-cache-id", plan },
      payload: { nodes: [], links: [] },
      inSceneIds: new Set<string>(),
      materializableIds: new Set<string>(),
    });
    vi.spyOn(connectorRegistry, "forId").mockReturnValue({
      supportsRemoteOperation: () => true,
      executeRemoteQuery: execute,
    } as never);

    const result = await executeRemoteQuery({ id: "query-42", plan });

    expect(execute).toHaveBeenCalledWith(plan, expect.any(Object));
    expect(result.descriptor.id).toBe("query-42");
  });

  it("caches a load within by its depth: the same depth is one fetch, another depth is another", async () => {
    const within = (depth?: number) => ({
      ...plan,
      sourceId: "source-depth-cache",
      operation: { kind: "load" as const, within: { roots: ["r"], ...(depth === undefined ? {} : { depth }) } },
    });
    const execute = vi.fn().mockImplementation(async (p: typeof plan) => ({
      descriptor: { id: "x", plan: p },
      payload: { nodes: [], links: [] },
      inSceneIds: new Set<string>(),
      materializableIds: new Set<string>(),
    }));
    vi.spyOn(connectorRegistry, "forId").mockReturnValue({
      supportsRemoteOperation: () => true,
      executeRemoteQuery: execute,
    } as never);

    await executeRemoteQuery({ id: "a", plan: within(1) });
    await executeRemoteQuery({ id: "b", plan: within(1) });
    expect(execute).toHaveBeenCalledTimes(1);
    await executeRemoteQuery({ id: "c", plan: within(2) });
    await executeRemoteQuery({ id: "d", plan: within() });
    expect(execute).toHaveBeenCalledTimes(3);
  });

  it("reads an imported source with no network, and holds a live one until the network is back", async () => {
    const execute = vi.fn().mockImplementation(async (p: typeof plan) => ({
      descriptor: { id: "x", plan: p },
      payload: { nodes: [], links: [] },
      inSceneIds: new Set<string>(),
      materializableIds: new Set<string>(),
    }));
    // Each connector as it is registered, but for what it fetches.
    const registered = connectorRegistry.forId.bind(connectorRegistry);
    vi.spyOn(connectorRegistry, "forId").mockImplementation((id) => ({
      ...registered(id),
      supportsRemoteOperation: () => true,
      describeRemoteJob: undefined,
      executeRemoteQuery: execute,
    }));
    // As the app's provider does: a mounted client takes up what it held once the network is back.
    queryClient.mount();
    onlineManager.setOnline(false);

    await executeRemoteQuery({ id: "vault", plan: { ...plan, sourceId: "offline-vault" } });
    expect(execute).toHaveBeenCalledTimes(1);

    const live = executeRemoteQuery({ id: "live", plan: { ...plan, connectorId: "wikidata", sourceId: "offline-live" } });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(execute).toHaveBeenCalledTimes(1);
    onlineManager.setOnline(true);
    await live;
    expect(execute).toHaveBeenCalledTimes(2);
    queryClient.unmount();
  });
});
