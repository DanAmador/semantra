import { toast } from "sonner";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { selectQueryLabelsShowing, togglePathLabels } from "./pathLabels";

import { pathThrough } from "@/entities/query/model/derivedQuery";
import type { NamedQuery } from "@/entities/query/model/namedQuery";
import { isLayerQuery, isPathQuery } from "@/entities/query/model/queryLayer";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";

vi.mock("sonner", () => ({ toast: vi.fn() }));

const query = (id: string, extra: Partial<NamedQuery> = {}): NamedQuery => ({
  id,
  handle: id.replace(/[^a-z0-9]/gi, ""),
  label: id,
  origin: "user",
  producer: { kind: "pipeline", source: { kind: "all" }, effectors: [] },
  ...extra,
});

const path = (id: string, extra: Partial<NamedQuery> = {}) =>
  query(id, { action: "highlight", target: "both", producer: { kind: "pipeline", source: pathThrough([["a"], ["b"]]), effectors: [] }, ...extra });

const remotePath = (id: string) =>
  query(id, {
    producer: {
      kind: "remote",
      plan: {
        kind: "remote",
        connectorId: "wikidata",
        sourceId: "wd",
        sourceName: "Wikidata",
        operation: { kind: "path", sources: [{ id: "Q1", label: "a" }], targets: [{ id: "Q2", label: "b" }] },
      },
    } as unknown as NamedQuery["producer"],
  });

/** A load or a Grouping: it holds every node, so labelling it names the whole Scene. */
const grouping = (extra: Partial<NamedQuery> = {}) =>
  query("grouping:1", { producer: { kind: "grouping", keys: [{ kind: "folder" }], arrange: true, outline: true } as NamedQuery["producer"], ...extra });

const labels = () => Object.fromEntries(useNamedQueryStore.getState().queries.map((q) => [q.id, q.labelsEnabled]));

beforeEach(() => {
  useNamedQueryStore.getState().clear();
  vi.mocked(toast).mockClear();
});

describe("layers (queryLayer.ts)", () => {
  it("names a path made from the selection or fetched from a source, and the selection, as layers", () => {
    expect(isPathQuery(path("path:1"))).toBe(true);
    expect(isPathQuery(remotePath("remote:1"))).toBe(true);
    expect(isPathQuery(grouping())).toBe(false);
    expect(isLayerQuery(query("selection:current"))).toBe(true);
    expect(isLayerQuery(query("load:1"))).toBe(false);
  });
});

describe("the Labels toggle (T): the labels on your paths", () => {
  it("labels your paths, and never a load or a Grouping, which would name every node", () => {
    useNamedQueryStore.setState({
      queries: [query("load:1"), grouping(), path("path:1"), remotePath("remote:1"), path("path:off", { enabled: false })],
    });
    togglePathLabels();
    expect(labels()).toEqual({
      "load:1": undefined,
      "grouping:1": undefined,
      "path:1": true,
      "remote:1": true,
      "path:off": undefined,
    });
    expect(selectQueryLabelsShowing(useNamedQueryStore.getState().queries)).toBe(true);
  });

  it("is pressed while any of your queries shows labels, and pressing it hides them all", () => {
    // A Grouping an older press labelled, and a lookup that opened labelled: the mess to clear.
    useNamedQueryStore.setState({
      queries: [grouping({ labelsEnabled: true }), query("lookup:1", { labelsEnabled: true }), path("path:1")],
    });
    expect(selectQueryLabelsShowing(useNamedQueryStore.getState().queries)).toBe(true);
    togglePathLabels();
    expect(labels()).toEqual({ "grouping:1": false, "lookup:1": false, "path:1": undefined });
    expect(selectQueryLabelsShowing(useNamedQueryStore.getState().queries)).toBe(false);

    // The next press brings back the paths' labels only.
    togglePathLabels();
    expect(labels()).toEqual({ "grouping:1": false, "lookup:1": false, "path:1": true });
  });

  it("leaves the selection, a switched-off query and the system's queries alone", () => {
    useNamedQueryStore.setState({
      queries: [
        query("selection:current", { action: "label", labelsEnabled: true }),
        query("off:1", { enabled: false, labelsEnabled: true }),
        query("system:1", { origin: "system", labelsEnabled: true }),
      ],
    });
    expect(selectQueryLabelsShowing(useNamedQueryStore.getState().queries)).toBe(false);
    togglePathLabels();
    expect(labels()).toEqual({ "selection:current": true, "off:1": true, "system:1": true });
  });

  it("says how to make a path when there is none to label", () => {
    useNamedQueryStore.setState({ queries: [query("load:1"), grouping()] });
    togglePathLabels();
    expect(labels()).toEqual({ "load:1": undefined, "grouping:1": undefined });
    expect(toast).toHaveBeenCalledWith(expect.stringContaining("press P"), expect.anything());
  });
});
