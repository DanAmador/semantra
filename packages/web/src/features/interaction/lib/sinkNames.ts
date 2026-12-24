import { getHost } from "@/shared/host/currentHost";

/** What the two sinks are called: plain words in Obsidian's pane (ticket 322). */
export const sinkNames = () =>
  getHost().preferredLayout === "thin"
    ? { gravity: "Magnet", semantic: "Topic magnet", one: "magnet", many: "magnets" }
    : { gravity: "Gravity sink", semantic: "Semantic sink", one: "sink", many: "sinks" };
