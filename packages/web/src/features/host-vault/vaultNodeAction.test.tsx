// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const vault = vi.hoisted(() => ({ id: "" }));
vi.mock("@/features/obsidian-connector/obsidianDataset", () => ({
  isObsidianDataset: (id: string) => id === vault.id,
}));
const run = vi.hoisted(() => vi.fn());
vi.mock("./hostCommandRunner", () => ({ runHostCommand: run }));

import { forgetSceneOpen, takeOpenedFromScene } from "./sceneOpenMemory";
import { openNoteOnModClick, startVaultNodeActions, vaultNodeActionKind, vaultNodeActions, vaultNotePath } from "./vaultNodeAction";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store/graphStore";
import "@/entities/query/lib/connectors";
import { IMPORTED_DATASET_PROPERTY } from "@/entities/query/lib/importedConnector/datasetGraph";
import { importedDatasetId, importedSceneId } from "@/entities/query/lib/importedConnector/identity";
import { NodeMenu } from "@/features/interaction/ui/CanvasContextMenu/NodeMenu";
import { InspectorActions } from "@/features/scene/panels/modules/NodeDetails/InspectorParts";
import { browserHost } from "@/shared/host/browserHost";
import { setHost } from "@/shared/host/currentHost";

const dataset = importedDatasetId("v.vault.json", "{}");
vault.id = dataset;
const id = (rawId: string) => importedSceneId(dataset, rawId);

/** One node per vault kind; the node's `type` is its kind, as the Obsidian Ready mapping reads it. */
const NODES: Array<[string, string, string]> = [
  ["note.md", "note", "A note"],
  ["task.md", "task", "A task"],
  ["board.canvas", "canvas", "A Canvas"],
  ["board.canvas#c1", "canvas_text", "A card"],
  ["board.canvas#c2", "canvas_web", "A web card"],
  ["board.canvas#c3", "canvas_group", "A group card"],
  ["docs", "folder", "docs"],
  ["tricky.md", "folder", "tricky.md"],
  ["tag:idea", "tag", "idea"],
  ["bookmarks:Reading", "bookmark_group", "Reading"],
];

const label = (item: HTMLElement) => item.querySelector("[data-menu-label]")?.textContent ?? item.textContent;
const labels = () => screen.getAllByRole("menuitem").map(label);

const openNote = vi.fn();
const host = { ...browserHost, kind: "obsidian" as const, openNote };

describe("a vault node's actions, by its kind", () => {
  it("names the kind an action is for: note, Canvas file, folder, and nothing for the rest", () => {
    const kinds = Object.fromEntries(NODES.map(([raw, type]) => [raw, vaultNodeActionKind(id(raw), type)]));
    expect(kinds).toEqual({
      "note.md": "open-note",
      "task.md": "open-note",
      "board.canvas": "open-canvas",
      "board.canvas#c1": null,
      "board.canvas#c2": null,
      "board.canvas#c3": null,
      docs: "show-folder",
      "tricky.md": "show-folder",
      "tag:idea": null,
      "bookmarks:Reading": null,
    });
  });

  it("offers nothing for a node of another Dataset", () => {
    expect(vaultNodeActionKind("imported-other:note.md", "note")).toBeNull();
    expect(vaultNotePath("imported-other:note.md")).toBeNull();
  });
});

describe("startVaultNodeActions", () => {
  afterEach(cleanup);

  it("lists no action when the host cannot open (the web app)", () => {
    const stop = startVaultNodeActions(browserHost);
    expect(browserHost.openNote).toBeUndefined();
    const brain = createGraphologyBrain();
    useGraphStore.setState({ brain });
    brain.mutate.addNode(id("note.md"), { id: id("note.md"), label: "A note", type: "note", active: true, properties: { [IMPORTED_DATASET_PROPERTY]: dataset } });
    render(<NodeMenu targetId={id("note.md")} onClose={() => {}} />);
    expect(labels()).not.toContain("Open note");
    stop();
  });
});

describe("the Explore menu and the Inspector, with a host that opens", () => {
  let stop: () => void;
  beforeEach(() => {
    const brain = createGraphologyBrain();
    useGraphStore.setState({ brain });
    for (const [raw, type, name] of NODES) {
      brain.mutate.addNode(id(raw), { id: id(raw), label: name, type, active: true, properties: { [IMPORTED_DATASET_PROPERTY]: dataset } });
    }
    stop = startVaultNodeActions(host);
  });
  afterEach(() => {
    stop();
    cleanup();
    forgetSceneOpen();
    vi.clearAllMocks();
  });

  const expected: Array<[string, string | null]> = [
    ["note.md", "Open note"],
    ["task.md", "Open note"],
    ["board.canvas", "Open Canvas"],
    ["docs", "Show only this folder"],
    ["tricky.md", "Show only this folder"],
    ["board.canvas#c1", null],
    ["board.canvas#c2", null],
    ["board.canvas#c3", null],
    ["tag:idea", null],
    ["bookmarks:Reading", null],
  ];
  const vaultLabels = ["Open note", "Open Canvas", "Show only this folder"];

  it.each(expected)("the menu for %s offers %s", (raw, action) => {
    render(<NodeMenu targetId={id(raw)} onClose={() => {}} />);
    const offered = labels().filter((text) => vaultLabels.includes(text!));
    expect(offered).toEqual(action ? [action] : []);
    // Right under Explore.
    if (action) expect(labels()[1]).toBe(action);
  });

  it.each(expected)("the Inspector for %s offers %s", (raw, action) => {
    const attributes = { id: id(raw), label: raw, type: NODES.find(([n]) => n === raw)![1], properties: { [IMPORTED_DATASET_PROPERTY]: dataset } };
    render(<InspectorActions node={{ id: id(raw), attributes, edges: [] }} />);
    const offered = screen.getAllByRole("button").map((b) => b.getAttribute("aria-label") ?? "").filter((text) => vaultLabels.includes(text));
    expect(offered).toEqual(action ? [action] : []);
  });

  it("opens the note by its path from the menu, and the click's own event goes to the host", () => {
    let closed = false;
    render(<NodeMenu targetId={id("note.md")} onClose={() => (closed = true)} />);
    fireEvent.click(screen.getByRole("menuitem", { name: "Open note" }), { metaKey: true });
    expect(openNote).toHaveBeenCalledTimes(1);
    const [path, event] = openNote.mock.calls[0] as [string, MouseEvent];
    expect(path).toBe("note.md");
    expect(event.metaKey).toBe(true);
    expect(closed).toBe(true);
    expect(takeOpenedFromScene("note.md")).toBe(true);
  });

  it("opens the Canvas file by its path from the Inspector, plain click and Cmd click", () => {
    const attributes = { id: id("board.canvas"), label: "A Canvas", type: "canvas", properties: { [IMPORTED_DATASET_PROPERTY]: dataset } };
    render(<InspectorActions node={{ id: id("board.canvas"), attributes, edges: [] }} />);
    const open = screen.getByRole("button", { name: "Open Canvas" });
    fireEvent.click(open);
    fireEvent.click(open, { ctrlKey: true });
    expect(openNote.mock.calls.map(([path]) => path)).toEqual(["board.canvas", "board.canvas"]);
    expect((openNote.mock.calls[0]![1] as MouseEvent).ctrlKey).toBe(false);
    expect((openNote.mock.calls[1]![1] as MouseEvent).ctrlKey).toBe(true);
  });

  it("shows only the folder through the host command, and opens nothing", () => {
    render(<NodeMenu targetId={id("docs")} onClose={() => {}} />);
    fireEvent.click(screen.getByRole("menuitem", { name: "Show only this folder" }));
    expect(run).toHaveBeenCalledWith({ kind: "show-items", items: { notes: [], folders: ["docs"] } });
    expect(openNote).not.toHaveBeenCalled();
    expect(takeOpenedFromScene("docs")).toBe(false);
  });

  it("stops listing the actions when the glue stops", () => {
    stop();
    render(<NodeMenu targetId={id("note.md")} onClose={() => {}} />);
    expect(labels()).not.toContain("Open note");
    stop = startVaultNodeActions(host);
  });
});

describe("vaultNodeActions", () => {
  it("lists three actions, all opening ones", () => {
    expect(vaultNodeActions(host).map((action) => [action.label, action.role])).toEqual([
      ["Open note", "open"],
      ["Open Canvas", "open"],
      ["Show only this folder", "open"],
    ]);
  });
});

describe("a Cmd or Ctrl click on a node (obsidian-launch 317)", () => {
  const keys = (held: Partial<Record<"shift" | "ctrl" | "alt" | "meta", boolean>>) => ({ shift: false, ctrl: false, alt: false, meta: false, ...held });
  let undo: () => void = () => undefined;

  beforeEach(() => {
    const brain = createGraphologyBrain();
    useGraphStore.setState({ brain });
    for (const [raw, type, name] of NODES) {
      brain.mutate.addNode(id(raw), { id: id(raw), label: name, type, active: true, properties: { [IMPORTED_DATASET_PROPERTY]: dataset } });
    }
    undo = setHost(host);
  });
  afterEach(() => {
    undo();
    forgetSceneOpen();
    vi.restoreAllMocks();
    vi.clearAllMocks();
  });

  it("opens a note with Ctrl off a Mac, handing the host the keys, and remembers the open", () => {
    expect(openNoteOnModClick(id("note.md"), keys({ ctrl: true }))).toBe(true);
    const [path, event] = openNote.mock.calls[0] as [string, MouseEvent];
    expect([path, event.ctrlKey, event.metaKey]).toEqual(["note.md", true, false]);
    expect(takeOpenedFromScene("note.md")).toBe(true);
  });

  it("takes ⌘ and not Ctrl on a Mac", () => {
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)");
    expect(openNoteOnModClick(id("note.md"), keys({ ctrl: true }))).toBe(false);
    expect(openNoteOnModClick(id("note.md"), keys({ meta: true }))).toBe(true);
    expect(openNote).toHaveBeenCalledTimes(1);
  });

  it("leaves a plain click, a Shift click and every other node to select", () => {
    expect(openNoteOnModClick(id("note.md"), keys({}))).toBe(false);
    expect(openNoteOnModClick(id("note.md"), keys({ ctrl: true, shift: true }))).toBe(false);
    for (const [raw] of NODES.filter(([raw]) => !/^(note|task)\.md$/.test(raw))) {
      expect(openNoteOnModClick(id(raw), keys({ ctrl: true }))).toBe(false);
    }
    expect(openNote).not.toHaveBeenCalled();
  });

  it("does nothing in the web app, which cannot open", () => {
    undo();
    expect(openNoteOnModClick(id("note.md"), keys({ ctrl: true }))).toBe(false);
  });

  it("shows the click in the menu row", () => {
    const stop = startVaultNodeActions(host);
    render(<NodeMenu targetId={id("note.md")} onClose={() => {}} />);
    expect(screen.getByRole("menuitem", { name: "Open note" }).querySelector("kbd")?.textContent).toBe("Ctrl Click");
    stop();
    cleanup();
  });
});
