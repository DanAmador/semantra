import { getHost } from "@/shared/host/currentHost";

/**
 * Every word a person reads for the two sinks: plain ones in Obsidian's pane (ticket 322),
 * the web app's own elsewhere. Command verbs, ids and code names stay "sink".
 */
export const sinkNames = () =>
  getHost().preferredLayout === "thin"
    ? {
        gravity: "Magnet",
        semantic: "Topic magnet",
        /** A new topic magnet's name until its query is typed. */
        unnamed: "Topic magnet",
        one: "magnet",
        many: "magnets",
        force: "Topic magnets",
        forceEditor: "Topic magnet field",
        arrangeHint: "Place magnets by how much their notes overlap",
        score: "Magnet score",
        jobTarget: (_id: string) => "Topic magnet",
      }
    : {
        gravity: "Gravity sink",
        semantic: "Semantic sink",
        unnamed: "Semantic Sink",
        one: "sink",
        many: "sinks",
        force: "Semantic Sinks",
        forceEditor: "Semantic Shell Field",
        arrangeHint: "Place sinks by embedding-space overlap",
        score: "Sink score",
        jobTarget: (id: string) => `sink:${id}`,
      };
