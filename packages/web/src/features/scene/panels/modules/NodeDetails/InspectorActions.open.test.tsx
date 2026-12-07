// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { InspectorActions } from "./InspectorParts";
import type { DetailNode } from "./useInspectedNodeDetails";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store/graphStore";
import "@/entities/query/lib/connectors";
import { IMPORTED_DATASET_PROPERTY } from "@/entities/query/lib/importedConnector/datasetGraph";
import { importedDatasetId } from "@/entities/query/lib/importedConnector/identity";
import { registerImportedNodeAction } from "@/entities/query/lib/importedConnector/nodeActions";
import { TRUSTGRAPH_COLLECTION_PROPERTY } from "@/entities/query/lib/trustgraphConnector/connector";
import { wikidataNodeContextActions } from "@/entities/query/lib/wikidataConnector/nodeActions";
import { browserHost } from "@/shared/host/browserHost";
import { setHost } from "@/shared/host/currentHost";

const dataset = importedDatasetId("acme-rocket.github.json", "{}");
// The right-click menu's list, minus Explore: icon buttons named by their aria-label (quiet-scene 134).
const BUILT_IN = ["Pin node", "Find path from here...", "Load from source", "Hide"];
// A node its connector cannot fetch the neighbours of has no Load from source at all, not a greyed one.
const WITHOUT_LOAD = BUILT_IN.filter((name) => name !== "Load from source");
const nameOf = (element: Element) => (element.getAttribute("aria-label") ?? "").replace(/ \(new tab\)$/, "");

const show = (id: string, attributes: Record<string, unknown>) => {
  const brain = createGraphologyBrain();
  useGraphStore.setState({ brain });
  brain.mutate.addNode(id, { id, label: "N", active: true, ...attributes } as never);
  const node: DetailNode = { id, attributes: { id, label: "N", ...attributes }, edges: [] };
  render(<InspectorActions node={node} />);
  return within(screen.getByRole("group", { name: "Node actions" }));
};
const buttons = (group: ReturnType<typeof show>) => group.queryAllByRole("button").map(nameOf);
const links = (group: ReturnType<typeof show>) =>
  group.queryAllByRole("link").map((link) => [nameOf(link), link.getAttribute("href")]);
/** Every action in grid order, a link or a button. */
const names = (_group: ReturnType<typeof show>) =>
  [...screen.getByRole("group", { name: "Node actions" }).querySelectorAll("button, a")].map(nameOf);

const undo: Array<() => void> = [];
beforeEach(() => {
  undo.push(
    registerImportedNodeAction({ id: "test-load-commits", label: "Load commits", appliesTo: (n) => n.type === "Pull request", run: () => {} }),
  );
});
afterEach(() => {
  cleanup();
  undo.splice(0).forEach((fn) => fn());
});

describe("the Inspector's connector actions: open actions only, as a real link where there is an address", () => {
  it("shows a Wikidata node what it showed before: its page as a real link, first, and none of its tools", () => {
    const url = "https://www.wikidata.org/wiki/Q1";
    const group = show("wd:Q1", { type: "Person", properties: { wikidataId: "Q1", wikidataUrl: url } });
    expect(links(group)).toEqual([["View in Wikidata", url]]);
    expect(group.getByRole("link", { name: "View in Wikidata (new tab)" }).getAttribute("target")).toBe("_blank");
    expect(buttons(group)).toEqual(BUILT_IN);
    expect(names(group)).toEqual(["View in Wikidata", ...BUILT_IN]);
  });

  it("builds a Wikidata node's link from its id when it carries no address", () => {
    const group = show("wd:Q2", { type: "Person", properties: { wikidataId: "Q2" } });
    expect(links(group)).toEqual([["View in Wikidata", "https://www.wikidata.org/wiki/Q2"]]);
  });

  it("hands a Wikidata link to the host that opens addresses, and View in Wikidata in the menu goes the same way", () => {
    const openExternal = vi.fn();
    // Taken back in afterEach, so a failed expectation never leaves the host set for the next test.
    undo.push(setHost({ ...browserHost, kind: "obsidian", openExternal }));
    const group = show("wd:Q1", { type: "Person", properties: { wikidataId: "Q1", wikidataUrl: "https://www.wikidata.org/wiki/Q1" } });
    const click = new MouseEvent("click", { bubbles: true, cancelable: true });
    group.getByRole("link").dispatchEvent(click);
    expect(click.defaultPrevented).toBe(true);
    expect(openExternal).toHaveBeenCalledWith("https://www.wikidata.org/wiki/Q1");
    const wikidataView = (wikidataNodeContextActions.find((action) => action.id === "wikidata:view"))!;
    wikidataView.run({ nodeId: "wd:Q1", sourceId: "" });
    expect(openExternal).toHaveBeenCalledTimes(2);
    expect(openExternal).toHaveBeenLastCalledWith("https://www.wikidata.org/wiki/Q1");
  });

  // F12: a Wikidata node with no Wikidata address of its own but a web address: its View in Wikidata
  // has no href (a button), and the address link sits beside it.
  // Today a node Wikidata owns always has a page (its id makes one), so the page is withheld here to
  // reach the branch: View in Wikidata without an href, beside the node's own address.
  it("gives a Wikidata node whose page cannot be made the address link beside a View in Wikidata button", () => {
    const url = "https://example.org/q3";
    const view = wikidataNodeContextActions.find((action) => action.id === "wikidata:view")!;
    const pageOf = view.href;
    view.href = () => null;
    undo.push(() => {
      view.href = pageOf;
    });
    const group = show("wd:Q3", { type: "Person", properties: { wikidataId: "Q3", url } });
    expect(buttons(group)).toContain("View in Wikidata");
    expect(links(group)).toEqual([["Open on example.org", url]]);
    expect(names(group)).toEqual(["View in Wikidata", "Open on example.org", ...BUILT_IN]);
  });

  it("shows a GitHub pull request without its address what it showed before, and not Load commits", () => {
    const group = show(`${dataset}:pull:2`, { type: "Pull request", properties: { [IMPORTED_DATASET_PROPERTY]: dataset } });
    expect(names(group)).toEqual(WITHOUT_LOAD);
    expect(links(group)).toEqual([]);
  });

  it("opens a node's address as a real link: href, new tab, no opener, the address as its title", () => {
    const url = "https://github.com/acme/rocket/pull/2";
    const group = show(`${dataset}:pull:2`, { type: "Pull request", properties: { [IMPORTED_DATASET_PROPERTY]: dataset, url } });
    const open = group.getByRole("link", { name: "Open on github.com (new tab)" });
    expect(open.getAttribute("href")).toBe(url);
    expect(open.getAttribute("target")).toBe("_blank");
    expect(open.getAttribute("rel")).toBe("noopener noreferrer");
    expect(open.getAttribute("title")).toContain(url);
    expect(names(group)).not.toContain("Load commits");
  });

  it("puts the open action first in the grid", () => {
    const group = show(`${dataset}:pull:2`, { type: "Pull request", properties: { [IMPORTED_DATASET_PROPERTY]: dataset, url: "https://github.com/a/b" } });
    const all = group.getAllByRole("button").length + group.getAllByRole("link").length;
    expect(all).toBe(4);
    expect(screen.getByRole("group", { name: "Node actions" }).firstElementChild).toBe(group.getByRole("link"));
  });

  it("offers a node with no address no link", () => {
    const group = show(`${dataset}:note`, { type: "Note", properties: { [IMPORTED_DATASET_PROPERTY]: dataset, name: "N" } });
    expect(group.queryByRole("link")).toBeNull();
  });

  it("keeps the link on a node of a connector that declares no open action (a TrustGraph node)", () => {
    const url = "https://example.com/doc";
    const group = show("tg:1", { type: "Document", properties: { [TRUSTGRAPH_COLLECTION_PROPERTY]: "docs", url } });
    expect(group.getByRole("link", { name: "Open on example.com (new tab)" }).getAttribute("href")).toBe(url);
  });

  it("adds the address link beside an open action that has none, so a node with an address never loses its anchor", () => {
    const url = "https://example.com/page";
    undo.push(registerImportedNodeAction({ id: "test-open-doc", label: "Open note", role: "open", run: () => {} }));
    const group = show(`${dataset}:note`, { type: "Note", properties: { [IMPORTED_DATASET_PROPERTY]: dataset, url } });
    expect(buttons(group)).toContain("Open note");
    expect(links(group)).toEqual([["Open on example.com", url]]);
  });

  it("keeps the link on a node no connector owns", () => {
    const group = show("plain:1", { type: "Thing", properties: { url: "https://example.org/x" } });
    expect(group.getByRole("link", { name: "Open on example.org (new tab)" })).toBeTruthy();
  });

  it("hands the address to a host that opens addresses itself, and follows the link otherwise", () => {
    const url = "https://github.com/acme/rocket/pull/2";
    const attrs = { type: "Pull request", properties: { [IMPORTED_DATASET_PROPERTY]: dataset, url } };
    let group = show(`${dataset}:pull:2`, attrs);
    const plain = new MouseEvent("click", { bubbles: true, cancelable: true });
    group.getByRole("link").dispatchEvent(plain);
    expect(plain.defaultPrevented).toBe(false);
    cleanup();

    const openExternal = vi.fn();
    // Taken back in afterEach, so a failed expectation never leaves the host set for the next test.
    undo.push(setHost({ ...browserHost, kind: "obsidian", openExternal }));
    group = show(`${dataset}:pull:2`, attrs);
    const intercepted = new MouseEvent("click", { bubbles: true, cancelable: true });
    group.getByRole("link").dispatchEvent(intercepted);
    expect(intercepted.defaultPrevented).toBe(true);
    expect(openExternal).toHaveBeenCalledWith(url);
    fireEvent.click(document.body);
  });

  it("leaves an http link to the browser, since a host that opens addresses takes only https ones", () => {
    const url = "http://example.org/x";
    const attrs = { type: "Thing", properties: { url } };
    const openExternal = vi.fn();
    // Taken back in afterEach, so a failed expectation never leaves the host set for the next test.
    undo.push(setHost({ ...browserHost, kind: "obsidian", openExternal }));
    const group = show("plain:2", attrs);
    const click = new MouseEvent("click", { bubbles: true, cancelable: true });
    group.getByRole("link").dispatchEvent(click);
    expect(click.defaultPrevented).toBe(false);
    expect(openExternal).not.toHaveBeenCalled();
    fireEvent.click(document.body);
  });
});
