import { describe, expect, it } from "vitest";

import { connectorProvenanceKind, type ConnectorDefinition } from "./connector";

describe("connectorProvenanceKind", () => {
  it.each([
    ["client-fetch", "client-runs"],
    ["client-import", "session"],
  ] as const)("%s -> %s", (materialization, kind) => {
    expect(connectorProvenanceKind({ materialization } as Pick<ConnectorDefinition, "materialization">)).toBe(kind);
  });
});
