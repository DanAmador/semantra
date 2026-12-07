import { privateConnectorPacks } from "virtual:semantra/private-connector-packs";

import type { PrivateConnectorPack } from "./privateConnectorPack";


/**
 * The private Connectors this build includes, loaded and registered at boot (#192).
 *
 * The list comes from the build (`privateConnectorBuild.ts`): each private Connector is a package
 * of the workspace beside the web's, and the build's virtual module lists the packs it includes,
 * each with an `import()` of its module. A pack the build does not include is not in the list, so
 * its code, copy and id are in none of what the build emits. A checkout without private packages,
 * such as the public repo, lists none, and this function does nothing.
 *
 * A pack that loads is registered whole (`registerPrivateConnectorPack`): its entry, which is
 * what makes the Connector available to the rest of the app (`connectorAvailability`), and with
 * it its panels, its View menu rows and its palette candidates. The registrar is itself loaded
 * only with a pack.
 */
const registered = async (loading: Promise<PrivateConnectorPack>): Promise<PrivateConnectorPack> => {
  const [{ registerPrivateConnectorPack }, pack] = await Promise.all([import("./privateConnectorPack"), loading]);
  registerPrivateConnectorPack(pack);
  return pack;
};

/** Load and register every pack this build includes. Resolves to them: none in a public build. */
export const loadPrivateConnectorPacks = async (): Promise<PrivateConnectorPack[]> => {
  const packs: PrivateConnectorPack[] = [];
  for (const { load } of privateConnectorPacks) packs.push(await registered(load()));
  return packs;
};
