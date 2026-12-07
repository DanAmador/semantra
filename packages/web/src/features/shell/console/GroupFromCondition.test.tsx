// @vitest-environment jsdom
// The Legend's "+ Group from a condition" (grouping colours and query Groups, task 4): on a
// Grouping by query lines, a foot row opens a form (Condition, Name (optional), Add). Add writes
// one query line with no appearance action; the `queries` key makes it a Group.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { toast } = vi.hoisted(() => ({ toast: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

import { GroupFromCondition } from "./GroupFromCondition";
import { GroupsFilter, useShownGroupingLine } from "./GroupsFilter";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store/graphStore";
import { setLiveGrouping } from "@/entities/query/command/groupingCommands";
import { runQueryCommand } from "@/entities/query/command/runQueryCommand";
import { byKind } from "@/entities/query/model/derivedQuery";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useKeyboardAdapter } from "@/features/interaction/adapters/useKeyboardAdapter";
import { useInteractionHubStore } from "@/features/interaction/state/interactionHubStore";
import { __resetQueryHistoryForTest, undo } from "@/features/interaction/state/queryHistoryStore";
import { setStructuralEnabled } from "@/features/scene/query-explorer/structuralQueryControls";
import { installCommandPaletteDom } from "@/shared/test/commandPaletteDom";

installCommandPaletteDom();

const SCENE = {
  nodes: [
    { id: "main", label: "main.ts", type: "code", properties: { source_file: "src/main.ts" } },
    { id: "a", label: "a.ts", type: "code", properties: { source_file: "src/a.ts" } },
    { id: "readme", label: "README.md", type: "document", properties: { source_file: "docs/README.md" } },
  ],
  links: [],
};

const GroupsTab = () => {
  const line = useShownGroupingLine();
  return line ? <GroupsFilter line={line} /> : <p>No Groups tab</p>;
};

const pipelines = () => useNamedQueryStore.getState().queries.filter((query) => query.producer.kind === "pipeline");
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
const footRow = () => screen.getByRole("button", { name: "+ Group from a condition" });
const openForm = () => {
  fireEvent.click(footRow());
  return screen.getByRole("dialog", { name: "Group from a condition" });
};
const condition = () => screen.getByRole("textbox", { name: "Condition" });

describe("+ Group from a condition", () => {
  beforeEach(async () => {
    const brain = createGraphologyBrain();
    await brain.ingest(SCENE);
    useGraphStore.setState({ brain });
    useNamedQueryStore.setState({ queries: [], status: {} });
    __resetQueryHistoryForTest();
    await settle();
  });

  afterEach(() => {
    cleanup();
    __resetQueryHistoryForTest();
  });

  it("is a foot row only on a Grouping whose first key is queries", async () => {
    setLiveGrouping({ keys: [{ kind: "folder" }] });
    render(<GroupsTab />);
    await screen.findByRole("list", { name: "Groups" });
    expect(screen.queryByRole("button", { name: "+ Group from a condition" })).toBeNull();
    cleanup();
    useNamedQueryStore.setState({ queries: [], status: {} });
    setLiveGrouping({ keys: [{ kind: "queries" }] });
    render(<GroupsTab />);
    expect(await screen.findByRole("button", { name: "+ Group from a condition" })).toBeTruthy();
  });

  it("adds exactly one line with the given name as handle and no visual action", async () => {
    setLiveGrouping({ keys: [{ kind: "queries" }] });
    render(<GroupsTab />);
    await screen.findByRole("list", { name: "Groups" });
    const form = openForm();
    fireEvent.change(condition(), { target: { value: "kind = code" } });
    fireEvent.change(within(form).getByRole("textbox", { name: "Name (optional)" }), { target: { value: "Code" } });
    fireEvent.click(within(form).getByRole("button", { name: "Add" }));

    await waitFor(() => expect(pipelines()).toHaveLength(1));
    const [line] = pipelines();
    expect(line).toMatchObject({ handle: "code", label: "Code", origin: "user", producer: { source: byKind("code"), effectors: [] } });
    expect(line!.action).toBeUndefined();
    // The form closes and the Group is in the Legend.
    expect(screen.queryByRole("dialog", { name: "Group from a condition" })).toBeNull();
    const list = await screen.findByRole("list", { name: "Groups" });
    await waitFor(() => expect(within(list).getByText("Code")).toBeTruthy());
  });

  it("still adds a condition that matches no nodes, and says so in the foot", async () => {
    setLiveGrouping({ keys: [{ kind: "queries" }] });
    render(<GroupsTab />);
    await screen.findByRole("list", { name: "Groups" });
    openForm();
    fireEvent.change(condition(), { target: { value: "kind = nothing" } });
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    await waitFor(() => expect(pipelines()).toHaveLength(1));
    // The line is added: it may match later.
    expect(screen.getByRole("status").textContent).toBe("No nodes match kind = nothing");
    // The note goes when the form opens again.
    fireEvent.click(footRow());
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("the note goes once the line gains nodes", async () => {
    setLiveGrouping({ keys: [{ kind: "queries" }] });
    render(<GroupsTab />);
    await screen.findByRole("list", { name: "Groups" });
    openForm();
    fireEvent.change(condition(), { target: { value: "kind = nothing" } });
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    await waitFor(() => expect(pipelines()).toHaveLength(1));
    expect(screen.getByRole("status").textContent).toBe("No nodes match kind = nothing");
    // A node of that kind arrives (an ingest): the line now holds it, so it is a Group.
    await act(async () => {
      await useGraphStore.getState().brain.ingest({
        nodes: [{ id: "late", label: "late", type: "nothing", properties: {} }],
        links: [],
      });
    });
    await waitFor(() => expect(screen.queryByRole("status")).toBeNull());
  });

  it("the note goes once the line itself matches, though a newer line takes all its nodes", async () => {
    setLiveGrouping({ keys: [{ kind: "queries" }] });
    render(<GroupsTab />);
    await screen.findByRole("list", { name: "Groups" });
    openForm();
    fireEvent.change(condition(), { target: { value: "kind = nothing" } });
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    await waitFor(() => expect(pipelines()).toHaveLength(1));
    expect(screen.getByRole("status")).toBeTruthy();
    // A newer line with the same condition: it will be the one that holds the node (newest wins).
    await act(async () => {
      await runQueryCommand({ family: "traversal", kind: "addLine", source: byKind("nothing") });
    });
    expect(screen.getByRole("status")).toBeTruthy();
    await act(async () => {
      await useGraphStore.getState().brain.ingest({
        nodes: [{ id: "late", label: "late", type: "nothing", properties: {} }],
        links: [],
      });
    });
    // The first line has no Group now, yet it matches: nothing to say.
    await waitFor(() => expect(screen.queryByRole("status")).toBeNull());
  });

  it("the note goes when its line is removed", async () => {
    setLiveGrouping({ keys: [{ kind: "queries" }] });
    render(<GroupsTab />);
    await screen.findByRole("list", { name: "Groups" });
    openForm();
    fireEvent.change(condition(), { target: { value: "kind = nothing" } });
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    await waitFor(() => expect(pipelines()).toHaveLength(1));
    expect(screen.getByRole("status")).toBeTruthy();
    act(() => useNamedQueryStore.getState().removeByHandle(pipelines()[0]!.handle));
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("says nothing when the condition matches nodes", async () => {
    setLiveGrouping({ keys: [{ kind: "queries" }] });
    render(<GroupsTab />);
    await screen.findByRole("list", { name: "Groups" });
    openForm();
    fireEvent.change(condition(), { target: { value: "kind = code" } });
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    await waitFor(() => expect(pipelines()).toHaveLength(1));
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("with no name, the line gets no label of its own", async () => {
    setLiveGrouping({ keys: [{ kind: "queries" }] });
    render(<GroupsTab />);
    await screen.findByRole("list", { name: "Groups" });
    openForm();
    fireEvent.change(condition(), { target: { value: "[kind = document]" } });
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    await waitFor(() => expect(pipelines()).toHaveLength(1));
    expect(pipelines()[0]!.label).toBeUndefined();
    expect(pipelines()[0]!.handle.startsWith("autogen_")).toBe(true);
  });

  it("shows the parser's message for a condition that does not read, and adds nothing", async () => {
    setLiveGrouping({ keys: [{ kind: "queries" }] });
    render(<GroupsTab />);
    await screen.findByRole("list", { name: "Groups" });
    const form = openForm();
    const add = within(form).getByRole("button", { name: "Add" }) as HTMLButtonElement;
    // Empty: no complaint yet, Add waits.
    expect(add.disabled).toBe(true);
    expect(within(form).queryByRole("alert")).toBeNull();

    fireEvent.change(condition(), { target: { value: "code" } });
    expect(within(form).getByRole("alert").textContent).toBe('Invalid predicate "code".');
    expect(add.disabled).toBe(true);
    fireEvent.submit(form);
    fireEvent.keyDown(condition(), { key: "Enter" });
    expect(pipelines()).toHaveLength(0);

    fireEvent.change(condition(), { target: { value: "kind = code" } });
    expect(within(form).queryByRole("alert")).toBeNull();
    expect(add.disabled).toBe(false);
  });

  it("undo removes the added line", async () => {
    setLiveGrouping({ keys: [{ kind: "queries" }] });
    render(<GroupsTab />);
    await screen.findByRole("list", { name: "Groups" });
    await settle();
    openForm();
    fireEvent.change(condition(), { target: { value: "kind = code" } });
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    await waitFor(() => expect(pipelines()).toHaveLength(1));
    await settle();
    await undo();
    expect(pipelines()).toHaveLength(0);
  });

  it("is keyboard operable: Enter adds from either field, and focus returns to the foot row", async () => {
    setLiveGrouping({ keys: [{ kind: "queries" }] });
    render(<GroupsTab />);
    await screen.findByRole("list", { name: "Groups" });
    const form = openForm();
    // The condition field takes focus on open.
    expect(document.activeElement).toBe(condition());
    fireEvent.change(condition(), { target: { value: "kind = code" } });
    const name = within(form).getByRole("textbox", { name: "Name (optional)" });
    // Enter in a text field submits its form (jsdom: the browser's implicit submission is by the button).
    fireEvent.submit(name);
    await waitFor(() => expect(pipelines()).toHaveLength(1));
    await waitFor(() => expect(document.activeElement).toBe(footRow()));
  });

  it("Escape closes the form, adds nothing, forgets the text and returns focus to the foot row", async () => {
    setLiveGrouping({ keys: [{ kind: "queries" }] });
    render(<GroupsTab />);
    await screen.findByRole("list", { name: "Groups" });
    openForm();
    fireEvent.change(condition(), { target: { value: "kind = code" } });
    fireEvent.keyDown(condition(), { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Group from a condition" })).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(footRow()));
    expect(pipelines()).toHaveLength(0);
    openForm();
    expect((condition() as HTMLInputElement).value).toBe("");
  });
});

describe("the foot row on a phone (ticket semantra/scene-ux/092)", () => {
  afterEach(cleanup);

  // The phone's root font is 13px, so `min-h-10` measures 32.5px there: the floor is spelled in px.
  it("has a 40px touch floor on a phone and 30px on desktop", () => {
    const { rerender } = render(<GroupFromCondition variant="phone" />);
    expect(footRow().className).toContain("min-h-[40px]");
    expect(footRow().className).not.toContain("min-h-10 ");
    rerender(<GroupFromCondition />);
    expect(footRow().className).toContain("min-h-[30px]");
  });
});

describe("Escape in the form", () => {
  beforeEach(async () => {
    const brain = createGraphologyBrain();
    await brain.ingest(SCENE);
    useGraphStore.setState({ brain });
    useNamedQueryStore.setState({ queries: [], status: {} });
    __resetQueryHistoryForTest();
    await settle();
  });

  afterEach(() => {
    cleanup();
    __resetQueryHistoryForTest();
  });

  const Harness = () => {
    useKeyboardAdapter();
    return <GroupsTab />;
  };

  it.each(["Add button", "Condition field", "Name field"])(
    "on the %s closes the form only: the Scene's Escape shortcut does not run, and focus returns to the foot row",
    async (where) => {
      const dispatch = vi.spyOn(useInteractionHubStore.getState(), "dispatch");
      setLiveGrouping({ keys: [{ kind: "queries" }] });
      render(<Harness />);
      await screen.findByRole("list", { name: "Groups" });
      const form = openForm();
      const target =
        where === "Add button"
          ? within(form).getByRole("button", { name: "Add" })
          : where === "Condition field"
            ? condition()
            : within(form).getByRole("textbox", { name: "Name (optional)" });
      const event = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
      act(() => {
        target.dispatchEvent(event);
      });

      expect(screen.queryByRole("dialog", { name: "Group from a condition" })).toBeNull();
      await waitFor(() => expect(document.activeElement).toBe(footRow()));
      expect(dispatch).not.toHaveBeenCalled();
      dispatch.mockRestore();
    }
  );

  it("keeps its Escape from what holds it", async () => {
    const collapsed = vi.fn();
    setLiveGrouping({ keys: [{ kind: "queries" }] });
    const { container } = render(
      <section>
        <Harness />
      </section>
    );
    // A host's own Escape, as a native listener on its section (bubble phase).
    container.querySelector("section")!.addEventListener("keydown", collapsed);
    const bubble = vi.fn();
    document.body.addEventListener("keydown", bubble);
    await screen.findByRole("list", { name: "Groups" });
    openForm();
    act(() => {
      condition().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    document.body.removeEventListener("keydown", bubble);
    expect(bubble).not.toHaveBeenCalled();
    expect(collapsed).not.toHaveBeenCalled();
  });
});

describe("a line added from a condition", () => {
  beforeEach(async () => {
    const brain = createGraphologyBrain();
    await brain.ingest(SCENE);
    useGraphStore.setState({ brain });
    useNamedQueryStore.setState({ queries: [], status: {} });
    __resetQueryHistoryForTest();
    await settle();
  });

  afterEach(() => {
    cleanup();
    __resetQueryHistoryForTest();
  });

  it("switched off in Scene Queries and on again: no error, the Group goes and returns", async () => {
    setLiveGrouping({ keys: [{ kind: "queries" }] });
    render(<GroupsTab />);
    const list = await screen.findByRole("list", { name: "Groups" });
    openForm();
    fireEvent.change(condition(), { target: { value: "kind = code" } });
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    await waitFor(() => expect(pipelines()).toHaveLength(1));
    const id = pipelines()[0]!.id;
    await waitFor(() => expect(within(list).queryAllByRole("listitem").length).toBeGreaterThan(0));
    const groupCount = () => list.querySelectorAll(`[data-group-id="query:${id}"]`).length;
    await waitFor(() => expect(groupCount()).toBe(1));

    await setStructuralEnabled(id, false);
    expect(pipelines()[0]!.enabled).toBe(false);
    await waitFor(() => expect(groupCount()).toBe(0));

    await setStructuralEnabled(id, true);
    expect(pipelines()[0]!.enabled).not.toBe(false);
    await waitFor(() => expect(groupCount()).toBe(1));
  });
});
