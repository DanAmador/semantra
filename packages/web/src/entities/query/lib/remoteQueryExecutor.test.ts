import { afterEach, describe, expect, it, vi } from "vitest";

import { executeRemoteQuery } from "./remoteQueryExecutor";

import { connectorRegistry } from "@/entities/query/model/connector";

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
});
