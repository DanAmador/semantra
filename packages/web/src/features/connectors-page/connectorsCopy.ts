/**
 * The Connectors page's words (#201). What a Connector is, takes and can do comes from the
 * Connector library's own words (`LIBRARY_COPY`, and each entry's), so the page and the drawer say
 * the same. No em dashes.
 */
export const CONNECTORS_COPY = {
  title: "Connectors",
  description: "Everything that can be added to a Scene. Each Connector draws its Blueprint before anything is loaded.",
  /** Over a Connector's page: the way back to every Connector. */
  allConnectors: "All Connectors",
  /** A Connector's page: its one action, to the Scene with its entry open in the Datasets drawer. */
  useInScene: "Use it in the Scene",
  useInSceneTitle: "Open the Scene with {name} in the Datasets drawer",
  /** A Connector that fetches draws a small Blueprint written by hand. */
  sample: "Sample",
  /** Your mappings are read from this browser on a page opened on its own. */
  reading: "Reading what this browser keeps…",
  notFound: {
    title: "No Connector here",
    body: "There is no Connector at this address.",
    back: "See every Connector",
  },
} as const;
