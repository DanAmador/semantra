import { readObsidianIndex, type IndexedNote } from "@semantra/core";
import { beforeEach, describe, expect, it } from "vitest";

import { importVaultBundle } from "./obsidianDataset";

import { useGraphStore } from "@/entities/brain/store";
import { liveGroupingLine } from "@/entities/query/command/groupingCommands";
// Boot-time registration, as main.tsx does it.
import "@/entities/query/lib/connectors";
import { useImportedDatasetStore } from "@/entities/query/lib/importedConnector/datasetStore";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import { groupingMembershipFor } from "@/features/scene/derivation/groupings/activeGroupings";
import { queryClient } from "@/shared/api/queryClient";

const note = (path: string, text = "# A note", extra: Partial<IndexedNote> = {}): IndexedNote => ({
  path,
  text,
  modified: 1,
  size: text.length,
  refs: [],
  tags: [],
  ...extra,
});

// Plain notes, a `Type:` line the Mapping lists, ones it does not, a `type` property, and a property
// that reads like another file's path. Three notes to a folder: a smaller Group folds into "other".
const NOTES = [
  note("Travel/Lisbon.md", "# Lisbon", { tags: ["#city"] }),
  note("Travel/Kyoto.md", "# Kyoto\nType: recipe"),
  note("Travel/Porto.md"),
  note("Travel/Rail/Night trains.md", "# Night trains\nType: task"),
  note("Travel/Rail/Tickets.md"),
  note("Travel/Rail/Sleepers.md"),
  note("Garden/Bees.md", "# Bees", { frontmatter: { type: "test" } }),
  note("Garden/Compost.md", "# Compost", { frontmatter: { source_file: "Books/compost.pdf" } }),
  note("Garden/Seeds.md"),
  note("Inbox.md"),
  note("Ideas.md", "# Ideas\nType: research"),
  note("Today.md"),
];

/** The Group each note ends in, as its labels, outermost first. */
const groupsOfNotes = () => {
  const { brain } = useGraphStore.getState();
  const spec = { keys: [{ kind: "folder" as const }] };
  const { membership } = groupingMembershipFor(brain, spec);
  const { groups, membership: ofNode } = membership;
  const labelOf = new Map(groups.map((group) => [group.id, group.label]));
  const found: Record<string, string> = {};
  brain.graph.forEachNode((_id, attrs) => {
    const path = attrs.properties?.externalId as string;
    if (!path.endsWith(".md")) return;
    const ids = ofNode.get(_id) ?? [];
    found[path] = ids.map((id) => labelOf.get(id)).join("/");
  });
  return found;
};

beforeEach(() => {
  useNamedQueryStore.getState().clear();
  useSceneDataSourceStore.getState().clearAll();
  useGraphStore.getState().resetScene();
  useImportedDatasetStore.getState().clear();
  queryClient.clear();
});

describe("grouping a vault by folder (311)", () => {
  const expected = {
    "Travel/Lisbon.md": "Travel",
    "Travel/Kyoto.md": "Travel",
    "Travel/Porto.md": "Travel",
    "Travel/Rail/Night trains.md": "Travel/Rail",
    "Travel/Rail/Tickets.md": "Travel/Rail",
    "Travel/Rail/Sleepers.md": "Travel/Rail",
    "Garden/Bees.md": "Garden",
    "Garden/Compost.md": "Garden",
    "Garden/Seeds.md": "Garden",
    "Inbox.md": "top level",
    "Ideas.md": "top level",
    "Today.md": "top level",
  };

  it("gives every note its folder's group, typed or not", async () => {
    await importVaultBundle(readObsidianIndex({ name: "V", notes: NOTES }), undefined, { reveal: false });
    expect(liveGroupingLine(useNamedQueryStore.getState().queries)?.producer.keys).toEqual([{ kind: "folder" }]);
    expect(groupsOfNotes()).toEqual(expected);
  });

  it("opens a vault with no typed note grouped by folder too", async () => {
    const paths = ["Travel/Lisbon.md", "Travel/Kyoto.md", "Travel/Porto.md", "Garden/Bees.md", "Garden/Seeds.md", "Garden/Compost.md"];
    const plain = paths.map((path) => note(path));
    await importVaultBundle(readObsidianIndex({ name: "V", notes: plain }), undefined, { reveal: false });
    expect(liveGroupingLine(useNamedQueryStore.getState().queries)?.producer.keys).toEqual([{ kind: "folder" }]);
    expect(groupsOfNotes()).toEqual(Object.fromEntries(paths.map((path) => [path, path.split("/")[0]])));
  });
});
