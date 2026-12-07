import { beforeEach, describe, expect, it } from "vitest";

import { editGroupingKeys, keysWithout, keysWithSlot } from "./groupingLineEdit";

import {
  groupingQueries,
  setFold,
  setGroupColor,
  setGroupingFlag,
  setLiveGrouping,
} from "@/entities/query/command/groupingCommands";
import type { GroupingKey } from "@/entities/query/model/grouping";
import { LIVE_GROUPING_ID } from "@/entities/query/model/groupingIds";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";

const folder: GroupingKey = { kind: "folder" };
const community: GroupingKey = { kind: "field", field: "community" };
const louvain: GroupingKey = { kind: "algorithm", algorithm: "louvain" };

const lines = () => groupingQueries(useNamedQueryStore.getState().queries);

describe("key slots", () => {
  it("replaces a key, or adds one after the last", () => {
    expect(keysWithSlot([folder], 0, community)).toEqual([community]);
    expect(keysWithSlot([folder], 1, community)).toEqual([folder, community]);
    expect(keysWithSlot([folder, community], 1, louvain)).toEqual([folder, louvain]);
  });

  it("swaps two keys rather than repeat one", () => {
    expect(keysWithSlot([folder, community], 0, community)).toEqual([community, folder]);
  });

  it("drops a key, never the only one", () => {
    expect(keysWithout([folder, community], 1)).toEqual([folder]);
    expect(keysWithout([folder], 0)).toEqual([folder]);
  });
});

describe("editing the live Group by's keys", () => {
  beforeEach(() => {
    useNamedQueryStore.setState({ queries: [], status: {} });
  });

  it("rewrites the line in place: same id and handle, new keys and label", () => {
    const line = setLiveGrouping({ keys: [folder] });
    editGroupingKeys(line.id, [folder, community]);
    const [edited] = lines();
    expect(lines()).toHaveLength(1);
    expect(edited!.id).toBe(LIVE_GROUPING_ID);
    expect(edited!.handle).toBe(line.handle);
    expect(edited!.producer.keys).toEqual([folder, community]);
    expect(edited!.label).toBe("group by folder then community");
    expect(edited!.producer.arrange).toBe(true);
    expect(edited!.producer.outline).toBe(true);
  });

  // Ticket 048: a line saved before `communities` was its word carries `group by louvain` as its
  // label. That is still a printed label, not a name the user wrote, so it follows the keys.
  it("lets a saved label printed with the old word follow the keys, and keeps the stored key as it was", () => {
    const line = setLiveGrouping({ keys: [louvain] });
    expect(line.label).toBe("group by communities");
    useNamedQueryStore.getState().upsert({ ...line, label: "group by louvain" });
    editGroupingKeys(line.id, [folder]);
    expect(lines()[0]!.label).toBe("group by folder");

    const again = setLiveGrouping({ keys: [folder, louvain] });
    useNamedQueryStore.getState().upsert({ ...again, label: "group by folder then louvain" });
    editGroupingKeys(again.id, [folder, community]);
    expect(lines()[0]!.label).toBe("group by folder then community");
  });

  it("saves the stored key, not the word a person reads", () => {
    const line = setLiveGrouping({ keys: [folder, louvain] });
    expect(line.label).toBe("group by folder then communities");
    const saved = JSON.stringify(lines()[0]!.producer);
    expect(saved).toContain('"algorithm":"louvain"');
    expect(saved).not.toContain("communities");
  });

  it("keeps a label the user wrote", () => {
    const line = setLiveGrouping({ keys: [folder] });
    useNamedQueryStore.getState().upsert({ ...line, label: "My folders" });
    editGroupingKeys(line.id, [community]);
    expect(lines()[0]!.label).toBe("My folders");
  });

  it("keeps the line's switches and its Groups' colours", () => {
    const line = setLiveGrouping({ keys: [folder] });
    setGroupColor(line.id, "src", "#ff0000");
    setGroupingFlag(line.id, "arrange", false);
    editGroupingKeys(line.id, [community]);
    expect(lines()[0]!.producer).toMatchObject({
      keys: [community],
      arrange: false,
      outline: true,
      groupColors: { src: "#ff0000" },
    });
  });

  it("drops the fold with the old keys, and keeps it when the keys are the same", () => {
    const line = setLiveGrouping({ keys: [folder] });
    setFold(line.id, { layer: 2, shut: ["g"] });
    useNamedQueryStore.getState().setEnabled(line.id, false);
    editGroupingKeys(line.id, [folder]);
    expect(lines()[0]!.enabled).not.toBe(false);
    expect(lines()[0]!.producer.fold).toEqual({ layer: 2, shut: ["g"] });

    editGroupingKeys(line.id, [folder, community]);
    expect(lines()[0]!.producer.keys).toEqual([folder, community]);
    expect("fold" in lines()[0]!.producer).toBe(false);
  });

  it("writes nothing for a key list that is the live line's and on", () => {
    const line = setLiveGrouping({ keys: [folder] });
    const before = useNamedQueryStore.getState().queries;
    editGroupingKeys(line.id, [{ kind: "folder" }]);
    expect(useNamedQueryStore.getState().queries).toBe(before);
  });

  it("switches a line that was off back on", () => {
    const line = setLiveGrouping({ keys: [folder] });
    useNamedQueryStore.getState().setEnabled(line.id, false);
    editGroupingKeys(line.id, [louvain]);
    expect(lines()[0]!.enabled).not.toBe(false);
    expect(lines()[0]!.producer.keys).toEqual([louvain]);
  });

  it("leaves a referenced Grouping as it was: the reference reads a frozen copy, the live line takes the new key", () => {
    const live = setLiveGrouping({ keys: [folder] });
    useNamedQueryStore.getState().upsert({
      id: "hide-src",
      handle: "hide-src",
      origin: "user",
      producer: {
        kind: "pipeline",
        source: { kind: "inGroup", grouping: live.id, group: "src" },
        effectors: [],
      },
    });

    editGroupingKeys(live.id, [louvain]);

    // Both Grouping lines exist: the copy the reference reads keeps its keys.
    const allLines = lines();
    expect(allLines).toHaveLength(2);
    const copy = allLines.find((l) => l.id !== LIVE_GROUPING_ID)!;
    expect(copy.producer.keys).toEqual([folder]);
    const hide = useNamedQueryStore.getState().queries.find((q) => q.id === "hide-src")!;
    expect(hide.producer).toMatchObject({ source: { kind: "inGroup", grouping: copy.id, group: "src" } });

    const active = allLines.find((l) => l.id === LIVE_GROUPING_ID)!;
    expect(active.producer.keys).toEqual([louvain]);
    expect(active.enabled).not.toBe(false);
  });

  it("edits no other line: a frozen copy is read-only", () => {
    setLiveGrouping({ keys: [folder] });
    useNamedQueryStore.getState().upsert({
      id: "grouping:copy",
      handle: "groupcopy",
      label: "group by community",
      origin: "user",
      producer: { kind: "grouping", keys: [community], arrange: false, outline: false },
    });
    const before = useNamedQueryStore.getState().queries;
    editGroupingKeys("grouping:copy", [folder]);
    expect(useNamedQueryStore.getState().queries).toBe(before);
  });
});
