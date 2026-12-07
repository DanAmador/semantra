import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Which private Connectors a build includes (CONTEXT.md: Private connector; #191, #192).
 *
 * A private Connector lives in its own package beside the web's, never in the web itself: a
 * package whose package.json names its pack, as
 * `"semantra": { "privateConnector": { "id": "acme", "pack": "./web/acmePack.ts" } }`.
 * The build finds those packages in the workspace (`findPrivateConnectorPacks`); a checkout without
 * them, such as the public repo, finds none, with no file that differs between the two.
 *
 * The app reads what was found through one virtual module (`privateConnectorPacksPlugin`): a list
 * of the packs this build includes, each with an `import()` of its module. A pack a build does not
 * include is not in that list, so the bundler never reaches its code, its copy or even its id.
 * Which are included: every one found in a development run or a test run, and in a production build
 * the ones the setting `VITE_PRIVATE_CONNECTORS` lists (comma-separated ids).
 *
 * This file sits beside the config, outside `src`: no module of the app may import it.
 */

/** The module the app imports for the packs this build includes. */
export const PRIVATE_CONNECTOR_PACKS_MODULE = "virtual:semantra/private-connector-packs";

/** A private Connector's package, as the build finds it: its entry id and its pack's file. */
export interface PrivateConnectorPackSource {
  id: string;
  /** Its package's name, as in its package.json. */
  name: string;
  /** The pack module's absolute path. It default-exports the pack. */
  pack: string;
}

interface DeclaringPackageJson {
  name?: string;
  semantra?: { privateConnector?: { id?: unknown; pack?: unknown } };
}

const webDir = dirname(fileURLToPath(import.meta.url));

/**
 * Every private Connector's package in the workspace: each `packages/*` folder, beside the web's
 * and in every folder above it, whose package.json names a pack. Looking in every folder above
 * keeps it working when the open packages sit one folder deeper than the private ones.
 */
export const findPrivateConnectorPacks = (from: string = webDir): PrivateConnectorPackSource[] => {
  const found = new Map<string, PrivateConnectorPackSource>();
  for (let dir = resolve(from); ; dir = dirname(dir)) {
    const packages = join(dir, "packages");
    if (existsSync(packages)) {
      for (const name of readdirSync(packages).sort()) {
        const json = join(packages, name, "package.json");
        if (!existsSync(json)) continue;
        const packageJson = JSON.parse(readFileSync(json, "utf8")) as DeclaringPackageJson;
        const declared = packageJson.semantra?.privateConnector;
        if (typeof declared?.id !== "string" || typeof declared.pack !== "string") continue;
        const pack = resolve(packages, name, declared.pack);
        if (!found.has(declared.id) && existsSync(pack)) found.set(declared.id, { id: declared.id, name: packageJson.name ?? name, pack });
      }
    }
    if (dirname(dir) === dir) break;
  }
  return [...found.values()];
};

/** The ids a setting lists: comma-separated, each trimmed and in lower case. */
export const listedPrivateConnectors = (setting: string | undefined): string[] =>
  (setting ?? "")
    .split(",")
    .map((id) => id.trim().toLowerCase())
    .filter((id) => id !== "");

/**
 * The ids a setting lists that are no private Connector's found here: a Ready mapping's id
 * (`cad-liaison`), a value written with its quotes, a misspelling, or a Connector whose package
 * this checkout does not have. Each is ignored.
 */
export const unknownPrivateConnectors = (
  listed: readonly string[],
  packs: readonly PrivateConnectorPackSource[],
): string[] => {
  const known = new Set(packs.map((pack) => pack.id));
  return [...new Set(listed)].filter((id) => !known.has(id));
};

/** What a build says of a setting that lists an unknown id, or `null` when every id is known. */
export const unknownPrivateConnectorsWarning = (
  setting: string | undefined,
  packs: readonly PrivateConnectorPackSource[],
): string | null => {
  const unknown = unknownPrivateConnectors(listedPrivateConnectors(setting), packs);
  if (unknown.length === 0) return null;
  const ids = packs.map((pack) => pack.id);
  return (
    `[connectors] VITE_PRIVATE_CONNECTORS lists what is no private Connector's id here, and it is ignored: ${unknown.join(", ")}. ` +
    (ids.length > 0 ? `The ids it can list: ${ids.join(", ")}.` : "This checkout has no private Connector.")
  );
};

/** The packs a build includes: all of them when `everything`, else the ones the setting lists. */
export const includedPrivateConnectorPacks = (
  packs: readonly PrivateConnectorPackSource[],
  setting: string | undefined,
  everything: boolean,
): PrivateConnectorPackSource[] => {
  const listed = new Set(listedPrivateConnectors(setting));
  return packs.filter((pack) => everything || listed.has(pack.id));
};

/** The virtual module's text: one entry per included pack, each loaded only when called. */
export const privateConnectorPacksModule = (included: readonly PrivateConnectorPackSource[]): string => {
  const entries = included.map(
    (pack) =>
      `  { id: ${JSON.stringify(pack.id)}, load: () => import(${JSON.stringify(pack.pack)}).then((module) => module.default) },`,
  );
  return `export const privateConnectorPacks = [\n${entries.join("\n")}\n];\n`;
};

/** The Vite plugin that serves {@link PRIVATE_CONNECTOR_PACKS_MODULE} with the packs a build includes. */
export const privateConnectorPacksPlugin = (included: readonly PrivateConnectorPackSource[]) => {
  const resolvedId = `\0${PRIVATE_CONNECTOR_PACKS_MODULE}`;
  return {
    name: "semantra-private-connector-packs",
    resolveId: (id: string) => (id === PRIVATE_CONNECTOR_PACKS_MODULE ? resolvedId : null),
    load: (id: string) => (id === resolvedId ? privateConnectorPacksModule(included) : null),
  };
};
