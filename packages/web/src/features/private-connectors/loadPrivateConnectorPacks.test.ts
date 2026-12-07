import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { PrivateConnectorPack } from "./privateConnectorPack";

/**
 * The loader registers what the build's list of packs holds, and nothing else (#192). The list is
 * the build's (`privateConnectorBuild.ts`); here it is mocked, as a build with those packs writes it.
 * `scripts/checkPublicBundle.mjs` checks what a real build emitted.
 */

const seen = { packLoads: 0, registrarImports: 0, registered: [] as unknown[] };

const PACK = { connector: { id: "acme" } } as unknown as PrivateConnectorPack;

/** The loader, loaded afresh over a list of `count` packs, each `PACK`. */
const loadWith = async (count: number) => {
  vi.resetModules();
  vi.doMock("virtual:semantra/private-connector-packs", () => ({
    privateConnectorPacks: Array.from({ length: count }, () => ({
      id: "acme",
      load: async () => {
        seen.packLoads += 1;
        return PACK;
      },
    })),
  }));
  vi.doMock("./privateConnectorPack", () => {
    seen.registrarImports += 1;
    return { registerPrivateConnectorPack: (pack: unknown) => seen.registered.push(pack) };
  });
  const { loadPrivateConnectorPacks } = await import("./loadPrivateConnectorPacks");
  return loadPrivateConnectorPacks();
};

beforeEach(() => {
  seen.packLoads = 0;
  seen.registrarImports = 0;
  seen.registered = [];
});

afterEach(() => {
  vi.doUnmock("virtual:semantra/private-connector-packs");
  vi.doUnmock("./privateConnectorPack");
});

describe("loadPrivateConnectorPacks", () => {
  it("loads and registers each pack the build includes", async () => {
    expect(await loadWith(1)).toEqual([PACK]);
    expect(seen).toEqual({ packLoads: 1, registrarImports: 1, registered: [PACK] });
  });

  it("loads nothing in a public build: no pack, and not the registrar either", async () => {
    expect(await loadWith(0)).toEqual([]);
    expect(seen).toEqual({ packLoads: 0, registrarImports: 0, registered: [] });
  });
});
