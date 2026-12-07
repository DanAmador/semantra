import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  findPrivateConnectorPacks,
  includedPrivateConnectorPacks,
  listedPrivateConnectors,
  privateConnectorPacksModule,
  type PrivateConnectorPackSource,
  unknownPrivateConnectors,
  unknownPrivateConnectorsWarning,
} from "../../../privateConnectorBuild";

/** How a build finds private Connectors and which it includes (#191, #192). */

/** A made-up workspace: `packages/<name>/package.json` for each entry, its pack file beside it. */
const workspace = (packages: Record<string, object>): string => {
  const root = mkdtempSync(join(tmpdir(), "semantra-packs-"));
  for (const [name, json] of Object.entries(packages)) {
    mkdirSync(join(root, "packages", name, "web"), { recursive: true });
    writeFileSync(join(root, "packages", name, "package.json"), JSON.stringify(json));
    writeFileSync(join(root, "packages", name, "web", "pack.ts"), "export default {};\n");
  }
  mkdirSync(join(root, "packages", "web"), { recursive: true });
  return root;
};

const PACK = (id: string): PrivateConnectorPackSource => ({ id, name: `@x/${id}`, pack: `/w/${id}/pack.ts` });

describe("finding private Connectors in the workspace", () => {
  it("finds every package beside the web's that names its pack, and nothing else", () => {
    const root = workspace({
      acme: { name: "@x/acme", semantra: { privateConnector: { id: "acme", pack: "./web/pack.ts" } } },
      plain: { name: "@x/plain" },
      broken: { name: "@x/broken", semantra: { privateConnector: { id: "broken", pack: "./web/missing.ts" } } },
    });
    expect(findPrivateConnectorPacks(join(root, "packages", "web"))).toEqual([
      { id: "acme", name: "@x/acme", pack: join(root, "packages", "acme", "web", "pack.ts") },
    ]);
  });

  it("finds none in a checkout without private packages, as the public repo is", () => {
    expect(findPrivateConnectorPacks(join(workspace({}), "packages", "web"))).toEqual([]);
  });
});

describe("the build setting", () => {
  it("lists the private Connectors a build includes, comma-separated", () => {
    expect(listedPrivateConnectors("acme")).toEqual(["acme"]);
    expect(listedPrivateConnectors(" Acme , ,other,")).toEqual(["acme", "other"]);
    expect(listedPrivateConnectors("")).toEqual([]);
    expect(listedPrivateConnectors(undefined)).toEqual([]);
  });

  it("includes every pack in a development or test run, else the ones it lists", () => {
    const packs = [PACK("acme"), PACK("zeta")];
    expect(includedPrivateConnectorPacks(packs, "", true)).toEqual(packs);
    expect(includedPrivateConnectorPacks(packs, "zeta", false)).toEqual([PACK("zeta")]);
    expect(includedPrivateConnectorPacks(packs, undefined, false)).toEqual([]);
    expect(includedPrivateConnectorPacks(packs, '"acme"', false)).toEqual([]);
  });

  it("writes one lazy import per included pack, and an empty list for none", () => {
    expect(privateConnectorPacksModule([])).toBe("export const privateConnectorPacks = [\n\n];\n");
    const text = privateConnectorPacksModule([PACK("acme")]);
    expect(text).toContain('{ id: "acme", load: () => import("/w/acme/pack.ts").then((module) => module.default) }');
  });
});

describe("a setting that lists what is no private Connector's id here", () => {
  it("is told apart: a Ready mapping's id, a value in quotes, a Connector this checkout lacks", () => {
    const packs = [PACK("acme")];
    expect(unknownPrivateConnectors(["acme"], packs)).toEqual([]);
    expect(unknownPrivateConnectors(listedPrivateConnectors('cad-liaison, "acme", graphify, acme'), packs)).toEqual([
      "cad-liaison",
      '"acme"',
      "graphify",
    ]);
  });

  it("is said when the build is configured, with the ids it can list", () => {
    const message = unknownPrivateConnectorsWarning('cad-liaison,"acme"', [PACK("acme")])!;
    expect(message).toContain("VITE_PRIVATE_CONNECTORS");
    expect(message).toContain('cad-liaison, "acme"');
    expect(message).toMatch(/can list: acme\b/);
    expect(message).not.toMatch(/[–—]/);
    expect(unknownPrivateConnectorsWarning("acme", [])).toContain("This checkout has no private Connector.");
  });

  it("says nothing of a setting that lists private Connectors only, or none", () => {
    expect(unknownPrivateConnectorsWarning("acme", [PACK("acme")])).toBeNull();
    expect(unknownPrivateConnectorsWarning("", [])).toBeNull();
    expect(unknownPrivateConnectorsWarning(undefined, [])).toBeNull();
  });
});
