// @vitest-environment jsdom
// "Colour nodes": the Outline Grouping's published Group colours become the node colour map the
// renderer reads, and a change marks node colours dirty and asks for a frame.
import { act, cleanup, render, waitFor } from "@testing-library/react";
import type { MutableRefObject } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { GroupNodeColorSync } from "./GroupNodeColorSync";
import type { NodeGeometryApi } from "./types";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store/graphStore";
import { setLiveGrouping, setGroupColor, setGroupingFlag, setPaintNodes } from "@/entities/query/command/groupingCommands";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { renderQueue } from "@/features/scene/canvas/render/renderQueue";
import { getActiveGroupings } from "@/features/scene/derivation/groupings/activeGroupings";
import {
  getGroupNodeColors,
  NO_GROUP_NODE_COLORS,
  setGroupNodeColors,
} from "@/features/scene/graph/style/groupNodeColors";
import { territoryThemeHex } from "@/features/scene/graph/view/Graph/Territories/territoryColors";
import { clearGroupColors, publishGroupColors } from "@/features/shell/console/groupColors";
import { useThemeStore } from "@/shared/lib/theme/themeStore";

const SCENE = {
  nodes: [
    { id: "a", label: "a", type: "code", properties: { source_file: "src/a.ts" } },
    { id: "b", label: "b", type: "code", properties: { source_file: "src/b.ts" } },
    { id: "c", label: "c", type: "code", properties: { source_file: "src/c.ts" } },
    { id: "d", label: "d", type: "doc", properties: { source_file: "docs/d.md" } },
    { id: "e", label: "e", type: "doc", properties: { source_file: "docs/e.md" } },
    { id: "f", label: "f", type: "doc", properties: { source_file: "docs/f.md" } },
  ],
  links: [],
};

const markNodeColorsDirty = vi.fn();
const nodeApiRef = { current: { markNodeColorsDirty } as unknown as NodeGeometryApi } as MutableRefObject<NodeGeometryApi | null>;

let requestFrame: ReturnType<typeof vi.spyOn>;

beforeEach(async () => {
  const brain = createGraphologyBrain();
  await brain.ingest(SCENE);
  useGraphStore.setState({ brain });
  useNamedQueryStore.setState({ queries: [], status: {} });
  clearGroupColors();
  setGroupNodeColors(NO_GROUP_NODE_COLORS);
  markNodeColorsDirty.mockClear();
  requestFrame = vi.spyOn(renderQueue, "requestFrame").mockImplementation(() => undefined);
});

afterEach(() => {
  cleanup();
  useThemeStore.setState({ theme: "light" });
  requestFrame.mockRestore();
  setGroupNodeColors(NO_GROUP_NODE_COLORS);
  clearGroupColors();
});

describe("GroupNodeColorSync", () => {
  it("holds nothing while the Grouping does not colour nodes", async () => {
    const line = setLiveGrouping({ keys: [{ kind: "folder" }] });
    render(<GroupNodeColorSync nodeApiRef={nodeApiRef} />);
    act(() => publishGroupColors(line.id, new Map([["folder:src", "#aa0000"]])));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(getGroupNodeColors().size).toBe(0);
    expect(markNodeColorsDirty).not.toHaveBeenCalled();
  });

  it("colours the nodes of a Group once the line paints, then marks colours dirty and asks for a frame", async () => {
    const line = setLiveGrouping({ keys: [{ kind: "folder" }] });
    render(<GroupNodeColorSync nodeApiRef={nodeApiRef} />);
    act(() => publishGroupColors(line.id, new Map([["folder:src", "#aa0000"], ["folder:docs", "#0000aa"]])));
    act(() => setPaintNodes(line.id, true));
    await waitFor(() => expect(getGroupNodeColors().get("a")).toBe("#aa0000"));
    expect(getGroupNodeColors().get("d")).toBe("#0000aa");
    expect(markNodeColorsDirty).toHaveBeenCalled();
    expect(requestFrame).toHaveBeenCalledWith("group-node-colors");
  });

  it("follows a changed colour, the line's own pick winning, and lets go when switched off", async () => {
    const line = setLiveGrouping({ keys: [{ kind: "folder" }] });
    setPaintNodes(line.id, true);
    render(<GroupNodeColorSync nodeApiRef={nodeApiRef} />);
    act(() => publishGroupColors(line.id, new Map([["folder:src", "#aa0000"]])));
    await waitFor(() => expect(getGroupNodeColors().get("a")).toBe("#aa0000"));

    act(() => setGroupColor(line.id, "folder:src", "#00aa00"));
    await waitFor(() => expect(getGroupNodeColors().get("a")).toBe("#00aa00"));

    markNodeColorsDirty.mockClear();
    act(() => setPaintNodes(line.id, false));
    await waitFor(() => expect(getGroupNodeColors().size).toBe(0));
    expect(markNodeColorsDirty).toHaveBeenCalled();
  });

  it("lets go when Outline is switched off, and when the component unmounts", async () => {
    const line = setLiveGrouping({ keys: [{ kind: "folder" }] });
    setPaintNodes(line.id, true);
    const view = render(<GroupNodeColorSync nodeApiRef={nodeApiRef} />);
    act(() => publishGroupColors(line.id, new Map([["folder:src", "#aa0000"]])));
    await waitFor(() => expect(getGroupNodeColors().get("a")).toBe("#aa0000"));

    act(() => setGroupingFlag(line.id, "outline", false));
    await waitFor(() => expect(getGroupNodeColors().size).toBe(0));

    act(() => setGroupingFlag(line.id, "outline", true));
    await waitFor(() => expect(getGroupNodeColors().get("a")).toBe("#aa0000"));
    view.unmount();
    expect(getGroupNodeColors().size).toBe(0);
  });

  it("does not paint nodes of a quiet Group (a number's \"no value\") unless the line coloured it", async () => {
    const brain = useGraphStore.getState().brain;
    await brain.ingest({
      nodes: [1, 2, 3, 4].map((score) => ({
        id: `s${score}`,
        label: `s${score}`,
        type: "code",
        properties: { score },
      })),
      links: [],
    });
    const line = setLiveGrouping({ keys: [{ kind: "number", number: { of: "field", field: "score" } }] });
    setPaintNodes(line.id, true);
    const groups = getActiveGroupings().outline!.groups;
    const quiet = groups.find((group) => group.tone?.ramp === "neutral")!;
    expect(quiet).toBeTruthy();
    render(<GroupNodeColorSync nodeApiRef={nodeApiRef} />);
    act(() =>
      publishGroupColors(line.id, new Map(groups.map((group) => [group.id, group === quiet ? "#eeeeee" : "#aa0000"])))
    );
    await waitFor(() => expect(getGroupNodeColors().get("s1")).toBe("#aa0000"));
    // The nodes with no score sit in the quiet Group: they keep their kind colour.
    expect(getGroupNodeColors().has("a")).toBe(false);

    act(() => setGroupColor(line.id, quiet.id, "#123456"));
    await waitFor(() => expect(getGroupNodeColors().get("a")).toBe("#123456"));
  });

  it("draws a node in the colour its territory shows on the canvas: shifted on dark, as is on paper", async () => {
    const line = setLiveGrouping({ keys: [{ kind: "folder" }] });
    setPaintNodes(line.id, true);
    act(() => setGroupColor(line.id, "folder:docs", "#3366cc"));
    useThemeStore.setState({ theme: "dark" });
    render(<GroupNodeColorSync nodeApiRef={nodeApiRef} />);
    act(() => publishGroupColors(line.id, new Map([["folder:src", "#aa0000"], ["folder:docs", "#3366cc"]])));
    await waitFor(() => expect(getGroupNodeColors().get("a")).toBe(territoryThemeHex("#aa0000", "dark")));
    // The line's own pick takes the same shift.
    expect(getGroupNodeColors().get("d")).toBe(territoryThemeHex("#3366cc", "dark"));
    expect(territoryThemeHex("#aa0000", "dark")).not.toBe("#aa0000");

    // Back to paper: the colours as they were published.
    act(() => useThemeStore.setState({ theme: "light" }));
    await waitFor(() => expect(getGroupNodeColors().get("a")).toBe("#aa0000"));
    expect(getGroupNodeColors().get("d")).toBe("#3366cc");
  });

  it("ignores colours published for another line", async () => {
    const line = setLiveGrouping({ keys: [{ kind: "folder" }] });
    setPaintNodes(line.id, true);
    render(<GroupNodeColorSync nodeApiRef={nodeApiRef} />);
    act(() => publishGroupColors("grouping:other", new Map([["folder:src", "#aa0000"]])));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(getGroupNodeColors().size).toBe(0);
  });
});
