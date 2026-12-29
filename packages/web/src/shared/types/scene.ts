/** Every Panel's id (docked layout spec §4): the built-in Panels, a private pack's, and the Datasets faces. */
export type PanelId =
  | "seed"
  | "graph-changes"
  | "physics"
  | "node-details"
  | "hierarchy-explorer"
  // The Timeline (scene-ux §3): its steps, off the Scene.
  | "timeline"
  // A private Connector's Panel (#192): only its name as a type. The Panel itself is registered
  // by the Connector's pack (`registerPanel`), in a build that includes it.
  | "liaison-analysis"
  | "datasets"
  | "connector-library"
  // The conversation with the graph; registered at boot where a server can answer.
  | "ask";

/** For old saved files only: the mode their `panels` were kept with. */
export type UIModeId = "explore" | "edit";
