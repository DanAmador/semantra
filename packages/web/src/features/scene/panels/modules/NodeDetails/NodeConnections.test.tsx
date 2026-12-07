// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const setHoveredEdge = vi.fn();
const setHoveredNode = vi.fn();
const clearHovered = vi.fn();
const updateEdgeAttributes = vi.fn();
const selectEdge = vi.fn();
const selectNode = vi.fn();

// The scene-store and selection-action wiring is exercised elsewhere (hoverStore.test.ts,
// selectionActions callers); here NodeConnections is tested in isolation against spies so a
// restyle can't silently drop a call without a assertion failing. Same pattern as
// RunFeedbackChip.test.tsx / KindLegend.test.tsx.
vi.mock("@/entities/brain/store", () => ({
  useHoverStore: (selector: (state: unknown) => unknown) =>
    selector({ setHoveredEdge, setHoveredNode, clearHovered }),
  useGraphStore: (selector: (state: unknown) => unknown) =>
    selector({ updateEdgeAttributes }),
}));

vi.mock("@/features/interaction/state/selectionActions", () => ({
  selectEdge: (...args: unknown[]) => selectEdge(...args),
  selectNode: (...args: unknown[]) => selectNode(...args),
}));

// A vault note is any id ending in .md here; the real test of that rule is vaultNodeAction.test.tsx.
vi.mock("@/features/host-vault/vaultNodeAction", () => ({
  vaultNotePath: (id: string) => (id.endsWith(".md") ? id : null),
}));

import { NodeConnections } from "./NodeConnections";

import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { browserHost } from "@/shared/host/browserHost";
import { setHost } from "@/shared/host/currentHost";
import type { HostLinkPassage } from "@/shared/host/hostPort";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  useNamedQueryStore.getState().clear();
});

// attributes.label is intentionally lowercase/raw here (as real edge data arrives, e.g. from
// Wikidata) so the assertions below only pass if NodeConnections humanizes it — pinning the
// rendered casing catches a regression back to the raw `String(edge.attributes.label ?? ...)`
// read that caused the two-casing defect (Properties tab showed "Instance Of", Relationships
// showed "instance of" for the same predicate).
const baseEdge = {
  key: "edge-1",
  attributes: { label: "located in", type: "located_in", confidence: 0.9 },
  otherNodeId: "node-42",
  otherNodeLabel: "Mount Fuji",
  direction: "incoming" as const,
};

describe("NodeConnections", () => {
  it("renders nothing for an empty edge list", () => {
    const { container } = render(<NodeConnections edges={[]} />);
    expect(container.firstChild).toBeNull();
  });

  it("groups rows under their relation, with its count, and renders the endpoint label", () => {
    render(
      <NodeConnections
        edges={[
          baseEdge,
          { ...baseEdge, key: "edge-2", direction: "outgoing", otherNodeLabel: "Honshu" },
        ]}
      />,
    );
    // Both rows share the same predicate in this fixture, humanized from the raw "located in"
    // attribute (see the note on `baseEdge`): one group, counting both.
    const group = screen.getByRole("region", { name: "Located In" });
    expect(group.querySelector("h4")?.textContent).toBe("Located In2");
    expect(screen.getAllByTestId("edge-row")).toHaveLength(2);
    expect(screen.queryByText("located in")).toBeNull();
    expect(screen.getByText("Mount Fuji")).toBeTruthy();
    expect(screen.getByText("Honshu")).toBeTruthy();
  });

  it("syncs hovered edge + node on pointer enter, and clears on pointer leave", () => {
    render(<NodeConnections edges={[baseEdge]} />);
    const row = screen.getByTestId("edge-row");

    fireEvent.pointerEnter(row);
    expect(setHoveredEdge).toHaveBeenCalledWith("edge-1");
    expect(setHoveredNode).toHaveBeenCalledWith("node-42");

    fireEvent.pointerLeave(row);
    expect(clearHovered).toHaveBeenCalledTimes(1);
  });

  it("selects both the edge and the other node in replace mode on a plain click", () => {
    render(<NodeConnections edges={[baseEdge]} />);
    fireEvent.click(screen.getByTestId("edge-row"));

    expect(selectEdge).toHaveBeenCalledWith("edge-1", "replace");
    expect(selectNode).toHaveBeenCalledWith("node-42", "replace");
  });

  it.each([
    ["shiftKey", { shiftKey: true }],
    ["metaKey", { metaKey: true }],
    ["ctrlKey", { ctrlKey: true }],
  ])("selects in add mode when %s is held", (_name, modifier) => {
    render(<NodeConnections edges={[baseEdge]} />);
    fireEvent.click(screen.getByTestId("edge-row"), modifier);

    expect(selectEdge).toHaveBeenCalledWith("edge-1", "add");
    expect(selectNode).toHaveBeenCalledWith("node-42", "add");
  });

  it("hides the connection through a hide Query from the visibility control, without triggering selection", () => {
    render(<NodeConnections edges={[baseEdge]} />);
    fireEvent.click(screen.getByRole("button", { name: "Hide connection" }));

    const query = useNamedQueryStore.getState().queries.find((entry) => entry.id === "hide-edge:edge-1");
    expect(query).toMatchObject({
      action: "hide",
      target: "edges",
      origin: "user",
      producer: { source: { kind: "byEdgeId", keys: ["edge-1"] } },
    });
    // The brain is never written directly: the derivation turns the link off.
    expect(updateEdgeAttributes).not.toHaveBeenCalled();
    expect(selectEdge).not.toHaveBeenCalled();
    expect(selectNode).not.toHaveBeenCalled();

    // Shown again from the same control.
    const show = screen.getByRole("button", { name: "Show connection" });
    expect(show.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(show);
    expect(useNamedQueryStore.getState().queries.some((entry) => entry.id === "hide-edge:edge-1")).toBe(false);
  });

  it("dims a connection another Query hides, and says so instead of offering Show", () => {
    render(
      <NodeConnections
        edges={[{ ...baseEdge, attributes: { ...baseEdge.attributes, active: false } }]}
      />,
    );
    const row = screen.getByTestId("edge-row");
    expect(row.className).toContain("border-dashed");
    expect(row.className).toContain("opacity-60");
    expect(screen.getByRole("button", { name: "Hidden by a query" }).hasAttribute("disabled")).toBe(true);
  });

  it("shows the target label, raw id, and filtered extra properties in the tooltip, excluding internal keys", async () => {
    render(<NodeConnections edges={[baseEdge]} />);
    // Repo convention (see StatusIconButton.test.tsx): Radix Tooltip's Trigger opens on
    // pointerMove, not pointerEnter, and user-event isn't a dependency here.
    fireEvent.pointerMove(screen.getByTestId("edge-row"), { pointerType: "mouse" });

    const idMatches = await screen.findAllByText("node-42");
    expect(idMatches.length).toBeGreaterThan(0);

    const confidenceMatches = await screen.findAllByText("confidence:");
    expect(confidenceMatches.length).toBeGreaterThan(0);
    const valueMatches = await screen.findAllByText("0.9");
    expect(valueMatches.length).toBeGreaterThan(0);

    // "type" is filtered out of the tooltip's extra-properties block; it must not appear
    // as a property row (its value "located_in" only appears there, nowhere else on the row).
    expect(screen.queryByText("located_in")).toBeNull();
  });
});

describe("NodeConnections: where a link is written (ticket 148)", () => {
  const note = (key: string, other: string, direction: "incoming" | "outgoing", type = "links_to") => ({
    key,
    attributes: { type },
    otherNodeId: other,
    otherNodeLabel: other.replace(/\.md$/, ""),
    direction,
  });
  const passage: HostLinkPassage = {
    body: { lines: ["Intro line.", "We build on [[b|B]] here."], highlight: { line: 1, start: 12, end: 19 } },
    property: "up",
  };
  let undo = () => undefined as void;
  const withHost = (linkPassage?: (source: string, target: string) => Promise<HostLinkPassage | null>) => {
    undo = setHost({ ...browserHost, kind: "obsidian", ...(linkPassage ? { linkPassage } : {}) });
  };
  afterEach(() => {
    undo();
    vi.unstubAllGlobals();
  });

  it("shows the passage as plain text with the link marked, and a property link's name, reading each pair once", async () => {
    const read = vi.fn(async () => passage);
    withHost(read);
    render(
      <NodeConnections
        nodeId="a.md"
        edges={[note("e1", "b.md", "outgoing"), note("e2", "b.md", "outgoing", "up"), note("e3", "c.md", "incoming")]}
      />,
    );
    const shown = await screen.findAllByTestId("link-passage");
    expect(shown).toHaveLength(2);
    expect(shown[0]!.textContent).toBe("Intro line.\nWe build on [[b|B]] here.");
    expect(shown[0]!.querySelector("mark")?.textContent).toBe("[[b|B]]");
    // Markdown is text, never rendered: the link stays its brackets, no anchor is made.
    expect(shown[0]!.querySelector("a")).toBeNull();
    expect(screen.getByText("Property · up")).toBeTruthy();
    // The incoming link is written in the other note; the two links to b.md share one read.
    expect(read.mock.calls).toEqual([
      ["a.md", "b.md"],
      ["c.md", "a.md"],
    ]);
  });

  it("reads a passage only once its row is on screen", async () => {
    const observers: { callback: IntersectionObserverCallback; disconnect: ReturnType<typeof vi.fn> }[] = [];
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        disconnect = vi.fn();
        constructor(public callback: IntersectionObserverCallback) {
          observers.push(this);
        }
        observe() {}
      },
    );
    const read = vi.fn(async () => passage);
    withHost(read);
    render(<NodeConnections nodeId="a.md" edges={[note("e1", "b.md", "outgoing")]} />);
    expect(read).not.toHaveBeenCalled();
    observers[0]!.callback([{ isIntersecting: true } as IntersectionObserverEntry], {} as IntersectionObserver);
    expect(await screen.findByTestId("link-passage")).toBeTruthy();
    expect(read).toHaveBeenCalledOnce();
    expect(observers[0]!.disconnect).toHaveBeenCalled();
  });

  it("shows nothing in a browser, nor for a link that is not between two notes", async () => {
    const { container } = render(<NodeConnections nodeId="a.md" edges={[note("e1", "b.md", "outgoing")]} />);
    const read = vi.fn(async () => passage);
    withHost(read);
    render(<NodeConnections nodeId="a.md" edges={[note("e2", "tag:idea", "outgoing", "tagged")]} />);
    await Promise.resolve();
    expect(screen.queryByTestId("link-passage")).toBeNull();
    expect(screen.queryByText(/Property/)).toBeNull();
    expect(read).not.toHaveBeenCalled();
    // The browser's row is the row alone: no empty box beside it.
    expect(container.querySelector("[data-testid=edge-row]")?.parentElement?.childElementCount).toBe(1);
  });
});
