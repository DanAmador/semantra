import { type ConnectorEntry, registerPrivateConnector } from "@/entities/query/model/connectorEntries";
import { type GraphFact, registerGraphFact } from "@/features/graph-facts/graphFacts";
import { registerPanel, type PanelDefinition } from "@/features/scene/dock/panelRegistry";

/**
 * A private Connector's pack (CONTEXT.md: Private connector; #192): everything that is only that
 * Connector's, as one value. A build that includes the Connector loads its pack at boot
 * (`loadPrivateConnectorPacks`) and registers it here; a build that does not never imports the
 * pack's module, so none of its code or copy is in what that build emits.
 *
 * A pack is one module per private Connector, and the only module outside the Connector's own
 * folders that imports them. What only its own panels use (its Tools, its calls to the server) needs no slot here: the pack's modules import it, so it comes and goes with them.
 */
export interface PrivateConnectorPack {
  /**
   * The Connector as a person meets it: its name, what it takes, and the Ready mapping it
   * carries. Its `kind` is `private`. A drop matches its Ready mapping and the drop hints name
   * its files only once this is registered.
   */
  connector: ConnectorEntry;
  /** Its Panels. Each is listed in the Panels menu after the built-in ones (spec R23). */
  panels?: readonly PanelDefinition[];
  /**
   * Its own Graph facts (#216; CONTEXT.md "Graph fact"): fields worked out for each node from the
   * Scene's graph, beside the ones every Dataset gets. Each groups, bands, shows in the Inspector and
   * the records table, like the number of links.
   */
  graphFacts?: readonly GraphFact[];
}

/**
 * Make a private Connector available here, with everything that is its own: its entry, its
 * Panels (and with them their rows in the Panels menu) and its Graph facts,
 * in one step, so none of them is ever there without the others (a part that cannot be registered
 * takes the rest back with it). Returns how to take it all back, which only a test needs.
 *
 * Where this runs matters, for two reasons the code does not show:
 * - The registries have no subscribers: a pack is registered before anything that reads them
 *   mounts. `bootScene` sees to it (it awaits the loader before the Workspace is restored and
 *   before the Scene's layer loads), and `app/sceneBootOrder.test.ts` pins it.
 * - This module imports the panel registry, and so the Scene's code, and only `bootScene` runs the
 *   loader. A page that opens without a Scene (`PAGES_WITHOUT_SCENE`, and the `/connectors` page
 *   of #201) sees no private Connector in `connectorEntries()` until `bootScene` has run. Such a
 *   page must run it, or the entry must learn to register without the panels.
 */
export const registerPrivateConnectorPack = (pack: PrivateConnectorPack): (() => void) => {
  const undo: (() => void)[] = [];
  const takeBack = () => {
    for (const take of undo.splice(0).reverse()) take();
  };
  try {
    undo.push(registerPrivateConnector(pack.connector));
    for (const panel of pack.panels ?? []) undo.push(registerPanel(panel));
    for (const fact of pack.graphFacts ?? []) undo.push(registerGraphFact(fact));
  } catch (error) {
    takeBack();
    throw error;
  }
  return takeBack;
};
