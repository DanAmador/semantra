import { beforeEach, describe, expect, it } from "vitest";

import { addToQueryFolder, dissolveQueryFolder, reorderSiblings } from "./queryFolderCommands";

import { byKind } from "@/entities/query/model/derivedQuery";
import type { CompoundProducer, NamedQuery } from "@/entities/query/model/namedQuery";
import { isQueryFolder, isSerializableQuery } from "@/entities/query/model/queryOrigin";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { serializeProducer } from "@/features/scene/query-explorer/builder/serializeProducer";

const structural = (
  id: string,
  handle: string,
  nodeKind = "Person"
): NamedQuery => ({
  id,
  handle,
  label: handle,
  role: "structural",
  origin: "user",
  producer: { kind: "pipeline", source: byKind(nodeKind), effectors: [] },
});

const byId = (id: string): NamedQuery | undefined =>
  useNamedQueryStore.getState().queries.find((q) => q.id === id);

const folderChildren = (folderId: string) => {
  const f = byId(folderId);
  if (!f || f.producer.kind !== "compound") throw new Error("not a Query folder");
  return (f.producer as CompoundProducer).children;
};

/** A Query folder exactly as a build before the rename (#125) saved it. */
const savedBeforeRename = (memberIds: string[]): NamedQuery => ({
  id: "group:legacy",
  handle: "group-1",
  label: "Group 1",
  role: "group",
  origin: "user",
  producer: {
    kind: "compound",
    op: "union",
    children: memberIds.map((memberId) => ({
      id: `group-ref:${memberId}`,
      handle: `autogen_groupref_${memberId}`,
      producer: { kind: "pipeline", source: { kind: "byQueryResult", queryId: memberId }, effectors: [] },
      origin: "system",
      transient: true,
    })),
  },
});

describe("queryFolderCommands", () => {
  beforeEach(() => {
    useNamedQueryStore.setState({ queries: [], status: {} });
  });

  describe("addToQueryFolder — create", () => {
    it("mints a Query folder, origin user, named Folder <n>, with both members as reference children", () => {
      const store = useNamedQueryStore.getState();
      store.upsert(structural("a", "a"));
      store.upsert(structural("b", "b"));

      const folderId = addToQueryFolder("a", "b");
      expect(folderId).toBeTruthy();

      const folder = byId(folderId!)!;
      expect(isQueryFolder(folder)).toBe(true);
      expect(folder.origin).toBe("user");
      expect(folder.handle).toBe("folder-1");
      expect(folder.label).toBe("Folder 1");
      expect(folder.producer.kind).toBe("compound");
      expect((folder.producer as CompoundProducer).op).toBe("union");

      // Children are reference pipelines keyed on the child id, NOT copies.
      const children = folderChildren(folderId!);
      expect(children).toHaveLength(2);
      for (const child of children) {
        expect(child.producer.kind).toBe("pipeline");
        if (child.producer.kind === "pipeline") {
          expect(child.producer.source.kind).toBe("byQueryResult");
        }
      }
      const refIds = children.map((c) =>
        c.producer.kind === "pipeline" && c.producer.source.kind === "byQueryResult"
          ? c.producer.source.queryId
          : undefined
      );
      expect(refIds).toContain("a");
      expect(refIds).toContain("b");

      // Both members nest under the folder via explicit parentId.
      expect(byId("a")!.parentId).toBe(folderId);
      expect(byId("b")!.parentId).toBe(folderId);
    });

    it("still stores the legacy names (role, id and reference prefixes), so older builds read it", () => {
      const store = useNamedQueryStore.getState();
      store.upsert(structural("a", "a"));
      store.upsert(structural("b", "b"));

      const folderId = addToQueryFolder("a", "b")!;
      const folder = byId(folderId)!;
      expect(folder.role).toBe("group");
      expect(folderId.startsWith("group:")).toBe(true);
      const [first] = folderChildren(folderId);
      expect(first?.id).toBe("group-ref:a");
      expect(first?.handle).toBe("autogen_groupref_a");
    });

    it("skips a taken folder handle", () => {
      const store = useNamedQueryStore.getState();
      store.upsert(structural("a", "a"));
      store.upsert(structural("b", "b"));
      store.upsert(structural("taken", "folder-1"));

      const folder = byId(addToQueryFolder("a", "b")!)!;
      expect(folder.handle).toBe("folder-2");
      expect(folder.label).toBe("Folder 2");
    });

    it("appends to an existing folder when the target is already a folder", () => {
      const store = useNamedQueryStore.getState();
      store.upsert(structural("a", "a"));
      store.upsert(structural("b", "b"));
      store.upsert(structural("c", "c"));

      const folderId = addToQueryFolder("a", "b")!;
      const again = addToQueryFolder(folderId, "c");
      expect(again).toBe(folderId);

      expect(folderChildren(folderId)).toHaveLength(3);
      expect(byId("c")!.parentId).toBe(folderId);
    });
  });

  describe("addToQueryFolder — guards", () => {
    it("rejects a self-drop", () => {
      useNamedQueryStore.getState().upsert(structural("a", "a"));
      expect(addToQueryFolder("a", "a")).toBeNull();
    });

    it("rejects filing a non-structural / non-selection role", () => {
      const store = useNamedQueryStore.getState();
      store.upsert(structural("a", "a"));
      store.upsert({
        ...structural("proj", "proj"),
        role: "system-projection",
      });
      expect(addToQueryFolder("a", "proj")).toBeNull();
    });

    it("allows filing a selection role", () => {
      const store = useNamedQueryStore.getState();
      store.upsert({ ...structural("a", "a"), role: "selection" });
      store.upsert({ ...structural("b", "b"), role: "selection" });
      expect(addToQueryFolder("a", "b")).toBeTruthy();
    });

    it("rejects putting a query into its own descendant (cycle)", () => {
      const store = useNamedQueryStore.getState();
      // `a` (fileable) is the parent of `b` (fileable) via parentId.
      store.upsert(structural("a", "a"));
      store.upsert({ ...structural("b", "b"), parentId: "a" });
      // Dropping `a` onto `b` would nest the ancestor under its descendant.
      expect(addToQueryFolder("b", "a")).toBeNull();
    });
  });

  describe("dissolveQueryFolder", () => {
    it("clears children parentId and removes the folder + binding", () => {
      const store = useNamedQueryStore.getState();
      store.upsert(structural("a", "a"));
      store.upsert(structural("b", "b"));
      const folderId = addToQueryFolder("a", "b")!;

      expect(dissolveQueryFolder(folderId)).toBe(true);
      expect(byId(folderId)).toBeUndefined();
      expect(byId("a")!.parentId).toBeUndefined();
      expect(byId("b")!.parentId).toBeUndefined();
    });

    it("is a no-op on an id that is not a Query folder", () => {
      useNamedQueryStore.getState().upsert(structural("a", "a"));
      expect(dissolveQueryFolder("a")).toBe(false);
    });
  });

  describe("a Query folder saved before the rename (#125)", () => {
    it("is still a Query folder: new members append to it and it dissolves", () => {
      const store = useNamedQueryStore.getState();
      store.setAll([
        { ...structural("a", "a"), parentId: "group:legacy" },
        { ...structural("b", "b"), parentId: "group:legacy" },
        structural("c", "c"),
        savedBeforeRename(["a", "b"]),
      ]);

      const folder = byId("group:legacy")!;
      expect(isQueryFolder(folder)).toBe(true);

      expect(addToQueryFolder("group:legacy", "c")).toBe("group:legacy");
      expect(folderChildren("group:legacy").map((child) => child.id)).toEqual([
        "group-ref:a",
        "group-ref:b",
        "group-ref:c",
      ]);
      expect(byId("c")!.parentId).toBe("group:legacy");
      // Its saved handle and label are the user's; the rename never rewrites them.
      expect(byId("group:legacy")!.handle).toBe("group-1");
      expect(byId("group:legacy")!.label).toBe("Group 1");

      expect(dissolveQueryFolder("group:legacy")).toBe(true);
      expect(byId("group:legacy")).toBeUndefined();
      expect(["a", "b", "c"].map((id) => byId(id)!.parentId)).toEqual([undefined, undefined, undefined]);
    });
  });

  describe("reorderSiblings", () => {
    it("reorders root siblings by first-seen array order", () => {
      const store = useNamedQueryStore.getState();
      store.upsert(structural("a", "a"));
      store.upsert(structural("b", "b"));
      store.upsert(structural("c", "c"));

      reorderSiblings(null, ["c", "a", "b"]);
      const order = useNamedQueryStore.getState().queries.map((q) => q.id);
      expect(order).toEqual(["c", "a", "b"]);
    });

    it("reorders only siblings sharing the parentId", () => {
      const store = useNamedQueryStore.getState();
      store.upsert(structural("a", "a"));
      store.upsert(structural("b", "b"));
      const folderId = addToQueryFolder("a", "b")!;
      store.upsert({ ...structural("x", "x"), parentId: folderId });
      store.upsert({ ...structural("y", "y"), parentId: folderId });

      reorderSiblings(folderId, ["y", "x", "b", "a"]);
      const kids = useNamedQueryStore
        .getState()
        .queries.filter((q) => q.parentId === folderId)
        .map((q) => q.id);
      expect(kids).toEqual(["y", "x", "b", "a"]);
    });
  });

  describe("serializeProducer on a Query folder", () => {
    it("returns empty text for a reference-child folder (folders have no grammar text) and does not throw", () => {
      const store = useNamedQueryStore.getState();
      store.upsert(structural("a", "a"));
      store.upsert(structural("b", "b"));
      const folderId = addToQueryFolder("a", "b")!;
      const folder = byId(folderId)!;
      expect(() => serializeProducer(folder.producer)).not.toThrow();
      expect(serializeProducer(folder.producer)).toBe("");
    });
  });

  describe("serialize round-trip (isSerializableQuery + setAll)", () => {
    it("preserves the folder tree (parentId + reference children) across restore", () => {
      const store = useNamedQueryStore.getState();
      store.upsert(structural("a", "a"));
      store.upsert(structural("b", "b"));
      const folderId = addToQueryFolder("a", "b")!;

      // Serialize filter, exactly as workspaceDoc does.
      const serialized = useNamedQueryStore
        .getState()
        .queries.filter(isSerializableQuery);

      // The folder itself is durable (origin user); the members are too.
      const ids = serialized.map((q) => q.id).sort();
      expect(ids).toEqual(["a", "b", folderId].sort());

      const folder = serialized.find((q) => q.id === folderId)!;
      expect(isQueryFolder(folder)).toBe(true);
      expect(folder.producer.kind).toBe("compound");
      expect((folder.producer as CompoundProducer).children).toHaveLength(2);

      // Restore.
      useNamedQueryStore.getState().setAll(serialized);

      const restoredFolder = byId(folderId)!;
      expect(restoredFolder.producer.kind).toBe("compound");
      expect(folderChildren(folderId)).toHaveLength(2);
      expect(byId("a")!.parentId).toBe(folderId);
      expect(byId("b")!.parentId).toBe(folderId);
    });

    it("holds children by reference — editing a child changes the composed set (no stale copy)", () => {
      const store = useNamedQueryStore.getState();
      store.upsert(structural("a", "a", "Person"));
      store.upsert(structural("b", "b", "Company"));
      const folderId = addToQueryFolder("a", "b")!;

      // The folder references child `a` by id, not by an embedded definition.
      const child = folderChildren(folderId).find(
        (c) =>
          c.producer.kind === "pipeline" &&
          c.producer.source.kind === "byQueryResult" &&
          c.producer.source.queryId === "a"
      );
      expect(child).toBeTruthy();

      // Edit child `a` (Person -> Location). The folder must not carry a stale
      // copy of the old definition — it only holds the reference.
      store.upsert(structural("a", "a", "Location"));

      const refStill = folderChildren(folderId).find(
        (c) =>
          c.producer.kind === "pipeline" &&
          c.producer.source.kind === "byQueryResult" &&
          c.producer.source.queryId === "a"
      );
      // The reference is unchanged (still points at `a`), so it resolves to the
      // child's *current* definition — proving no embedded copy was frozen.
      expect(refStill).toBeTruthy();
      expect(byId("a")!.producer).toEqual({
        kind: "pipeline",
        source: byKind("Location"),
        effectors: [],
      });
    });
  });
});
