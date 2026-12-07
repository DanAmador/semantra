import { beforeEach, describe, expect, it } from "vitest";

import { recaptureBlockFromScene } from "./blockRecapture";

import { setLiveGrouping } from "@/entities/query/command/groupingCommands";
import { LIVE_GROUPING_ID } from "@/entities/query/model/groupingIds";
import { isFrozenCopy } from "@/entities/query/model/liveGrouping";
import type { NamedQuery } from "@/entities/query/model/namedQuery";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSequenceStore } from "@/entities/query/store/sequenceStore";

const remote = (handle: string): NamedQuery =>
  ({ id: handle, handle, label: handle, origin: "user", producer: { kind: "remote" } }) as NamedQuery;

const copies = () => useNamedQueryStore.getState().queries.filter(isFrozenCopy);
const blockEnables = (id: string) =>
  useSequenceStore
    .getState()
    .sequences.flatMap((sequence) => sequence.blocks)
    .find((block) => block.id === id)!.enables;

describe("recaptureBlockFromScene (Update block)", () => {
  beforeEach(() => {
    useSequenceStore.getState().clear();
    useNamedQueryStore.getState().clear();
    useNamedQueryStore.getState().upsertMany([remote("seed"), remote("path")]);
    useSequenceStore
      .getState()
      .setSequences([{ id: "s1", title: "Arc", blocks: [{ id: "b1", enables: ["seed"] }] }]);
  });

  it("folds the Scene's queries into the Block", () => {
    recaptureBlockFromScene("b1");
    expect(blockEnables("b1")).toEqual(["seed", "path"]);
  });

  it("adds the live Group by's frozen copy, as Capture does", () => {
    setLiveGrouping({ keys: [{ kind: "folder" }] });
    recaptureBlockFromScene("b1");
    const [copy] = copies();
    expect(copies()).toHaveLength(1);
    expect(blockEnables("b1")).toEqual(["seed", "path", copy!.handle]);
  });

  it("reuses the copy a Block already names rather than minting another", () => {
    setLiveGrouping({ keys: [{ kind: "folder" }] });
    recaptureBlockFromScene("b1");
    recaptureBlockFromScene("b1");
    expect(copies()).toHaveLength(1);
    expect(blockEnables("b1")).toHaveLength(3);
  });

  it("names a different copy once the Group by has moved on, and drops the old one from the Block", () => {
    setLiveGrouping({ keys: [{ kind: "folder" }] });
    recaptureBlockFromScene("b1");
    const [first] = copies();
    setLiveGrouping({ keys: [{ kind: "algorithm", algorithm: "louvain" }] });
    recaptureBlockFromScene("b1");
    expect(copies()).toHaveLength(2);
    expect(blockEnables("b1")).not.toContain(first!.handle);
    expect(blockEnables("b1")).toHaveLength(3);
  });

  it("names no Grouping while the Group by is off", () => {
    setLiveGrouping({ keys: [{ kind: "folder" }] });
    useNamedQueryStore.getState().setEnabled(LIVE_GROUPING_ID, false);
    recaptureBlockFromScene("b1");
    expect(blockEnables("b1")).toEqual(["seed", "path"]);
    expect(copies()).toHaveLength(0);
  });
});
