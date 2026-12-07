import { beforeEach, describe, expect, it } from "vitest";

import { addToQueryFolder } from "@/entities/query/command/queryFolderCommands";
import { byKind } from "@/entities/query/model/derivedQuery";
import type { NamedQuery } from "@/entities/query/model/namedQuery";
import { isQueryFolder } from "@/entities/query/model/queryOrigin";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSequenceStore } from "@/entities/query/store/sequenceStore";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import { hydrateWorkspace, serializeWorkspace } from "@/entities/workspace/workspaceDoc";

const member = (id: string, parentId?: string): NamedQuery => ({
  id,
  handle: id,
  label: id,
  role: "structural",
  origin: "user",
  producer: { kind: "pipeline", source: byKind("Person"), effectors: [] },
  ...(parentId ? { parentId } : {}),
});

/**
 * A scene saved before Query folders had their name (#125), as it sits in localStorage or a
 * share link: the folder's role, id, handle, label and reference children all say "group".
 */
const savedBeforeRename = {
  version: 1,
  sources: [],
  namedQueries: [
    member("a", "group:legacy"),
    member("b", "group:legacy"),
    {
      id: "group:legacy",
      handle: "group-1",
      label: "Group 1",
      role: "group",
      origin: "user",
      producer: {
        kind: "compound",
        op: "union",
        children: ["a", "b"].map((memberId) => ({
          id: `group-ref:${memberId}`,
          handle: `autogen_groupref_${memberId}`,
          producer: { kind: "pipeline", source: { kind: "byQueryResult", queryId: memberId }, effectors: [] },
          origin: "system",
          transient: true,
        })),
      },
    },
  ],
  // A Timeline Block names the folder by its saved handle.
  sequences: [{ id: "s1", title: "Arc", blocks: [{ id: "b1", enables: ["group-1"] }] }],
  activeSequenceId: "s1",
};

const queryById = (id: string) => useNamedQueryStore.getState().queries.find((q) => q.id === id);

describe("workspaceDoc: Query folders", () => {
  beforeEach(() => {
    useNamedQueryStore.getState().clear();
    useSceneDataSourceStore.getState().clearAll();
    useSequenceStore.getState().clear();
  });

  it("loads a Query folder saved before the rename, and saves it back byte for byte", async () => {
    const stored = JSON.parse(JSON.stringify(savedBeforeRename)) as unknown;
    await hydrateWorkspace(stored);

    const folder = queryById("group:legacy");
    expect(folder && isQueryFolder(folder)).toBe(true);
    expect(folder?.handle).toBe("group-1");
    expect(folder?.label).toBe("Group 1");
    expect(queryById("a")?.parentId).toBe("group:legacy");
    expect(queryById("b")?.parentId).toBe("group:legacy");

    const resaved = serializeWorkspace();
    expect(resaved.namedQueries).toEqual(savedBeforeRename.namedQueries);
    expect(resaved.sequences).toEqual(savedBeforeRename.sequences);
    expect(resaved.activeSequenceId).toBe("s1");
  });

  it("saves a Query folder made now in the same stored shape, so older builds still read it", async () => {
    useNamedQueryStore.getState().setAll([member("a"), member("b")]);
    const folderId = addToQueryFolder("a", "b")!;

    const doc = JSON.parse(JSON.stringify(serializeWorkspace())) as typeof savedBeforeRename;
    const saved = doc.namedQueries.find((q) => q.id === folderId)!;
    expect(saved.role).toBe("group");
    expect(saved.id.startsWith("group:")).toBe(true);
    expect(saved.handle).toBe("folder-1");
    expect(saved.label).toBe("Folder 1");

    await hydrateWorkspace(doc);
    const restored = queryById(folderId);
    expect(restored && isQueryFolder(restored)).toBe(true);
    expect(queryById("a")?.parentId).toBe(folderId);
  });
});
