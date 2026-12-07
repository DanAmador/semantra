import type { ReadyMapping } from "../readyMappings";

/**
 * Graphify's `graph.json` (#141), read by the generic reader as Graphify's own reader did, to the
 * byte: each node by its id, `file_type` and `label`, grouped by `community`, with the path in
 * `source_file`; only Graphify's own fields kept; `contains` and `method` build the Hierarchy,
 * and each link reads from source to target though the file says it is undirected.
 */
export const GRAPHIFY_READY_MAPPING: ReadyMapping = {
  id: "graphify",
  name: "Graphify",
  shape: [{ keys: ["nodes", "links"], fields: { nodes: ["community", "file_type"], links: ["relation"] } }],
  mapping: {
  "version": 2,
  "fileCount": 1,
  "kinds": [],
  "relations": [],
  "containment": [],
  "fields": {
    "format": "node-link",
    "id": "id",
    "kind": "file_type",
    "label": "label",
    "assembly": null,
    "position": null,
    "cluster": "community",
    "clusterName": "community_name",
    "edgeKind": "relation",
    "edgeId": null,
    "confidence": "confidence",
    "sourceLocation": "source_file:source_location"
  },
  "readings": {
    "kinds": [
      {
        "kind": "code",
        "roles": {
          "id": "hide",
          "file_type": "hide",
          "label": "name",
          "community": "group",
          "source_file": "path"
        }
      },
      {
        "kind": "concept",
        "roles": {
          "id": "hide",
          "file_type": "hide",
          "label": "name",
          "community": "group",
          "source_file": "path"
        }
      },
      {
        "kind": "rationale",
        "roles": {
          "id": "hide",
          "file_type": "hide",
          "label": "name",
          "community": "group",
          "source_file": "path"
        }
      },
      {
        "kind": "document",
        "roles": {
          "id": "hide",
          "file_type": "hide",
          "label": "name",
          "community": "group",
          "source_file": "path"
        }
      }
    ],
    "relations": [
      {
        "relation": "contains",
        "meaning": "containment"
      },
      {
        "relation": "method",
        "meaning": "containment"
      }
    ],
    "linkDirection": "meaningful",
    "hiddenLinkFields": [
      "relation"
    ]
  }
},
  // The Blueprint of the app's sample graph, in summary (#193): what `summarizeBlueprint` gives for
  // `test/fixtures/graphify-obsidian-library-linker.json` read with the Mapping above.
  summary: {
    kinds: [{ name: "code" }, { name: "concept" }, { name: "document" }, { name: "rationale" }],
    relations: [
      { name: "calls", character: "dependency", pairs: [{ from: "code", to: "code" }] },
      {
        name: "conceptually_related_to",
        character: "similarity",
        pairs: [
          { from: "code", to: "code" },
          { from: "code", to: "concept" },
          { from: "concept", to: "concept" },
          { from: "concept", to: "rationale" },
          { from: "rationale", to: "rationale" },
        ],
      },
      { name: "contains", character: "containment", parentEnd: "source", pairs: [{ from: "code", to: "code" }] },
      {
        name: "implements",
        character: "containment",
        parentEnd: "source",
        pairs: [
          { from: "code", to: "code" },
          { from: "code", to: "concept" },
          { from: "concept", to: "code" },
        ],
      },
      { name: "imports_from", character: "dependency", pairs: [{ from: "code", to: "code" }] },
      { name: "method", character: "containment", parentEnd: "source", pairs: [{ from: "code", to: "code" }] },
      {
        name: "references",
        character: "dependency",
        pairs: [
          { from: "code", to: "code" },
          { from: "concept", to: "code" },
          { from: "concept", to: "concept" },
          { from: "concept", to: "rationale" },
          { from: "document", to: "concept" },
          { from: "document", to: "document" },
          { from: "document", to: "rationale" },
          { from: "rationale", to: "code" },
          { from: "rationale", to: "concept" },
        ],
      },
      {
        name: "semantically_similar_to",
        character: "similarity",
        pairs: [
          { from: "code", to: "code" },
          { from: "concept", to: "concept" },
          { from: "rationale", to: "rationale" },
        ],
      },
      { name: "shares_data_with", character: "dependency", pairs: [{ from: "code", to: "code" }] },
    ],
  },
};
