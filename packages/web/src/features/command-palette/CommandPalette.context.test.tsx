// @vitest-environment jsdom
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Spy on parseCommandText while keeping the rest of the module's real exports
// (lowerCandidate etc.) intact.
const parseCommandTextSpy = vi.fn(
  (..._args: unknown[]) => [] as import("@/entities/query/command/text").CommandCandidate[]
);
vi.mock("@/entities/query/command/text", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/entities/query/command/text")>();
  return {
    ...actual,
    parseCommandText: (...args: Parameters<typeof actual.parseCommandText>) => {
      parseCommandTextSpy(...args);
      return actual.parseCommandText(...args);
    },
  };
});

import { CommandPaletteContent } from "./CommandPalette";
import { useCommandPaletteStore } from "./commandPaletteStore";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store/graphStore";
import { installCommandPaletteDom } from "@/shared/test/commandPaletteDom";

installCommandPaletteDom();

// CommandPalette must reuse a single `queryContext` object across keystrokes so commandIndex's Fuse cache stays warm, and must pick up nodes added after mount instead of freezing the entity list.
describe("CommandPalette query context stability (H2)", () => {
  beforeEach(() => {
    // Fake timers include requestAnimationFrame here, so useCoalescedCallback's rAF branch flushes via vi.runAllTimers() without stubbing rAF away (which would crash cmdk's own cancelAnimationFrame calls).
    vi.useFakeTimers();

    useGraphStore.setState({ brain: createGraphologyBrain() });
    useCommandPaletteStore.getState().close();
    parseCommandTextSpy.mockClear();
  });

  afterEach(() => {
    cleanup();
    useCommandPaletteStore.getState().close();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  const renderPalette = (query: string, setQuery: (q: string) => void) =>
    render(
      <CommandPaletteContent sourceId="test-source" query={query} setQuery={setQuery} />
    );

  it("passes the SAME context object to parseCommandText across keystrokes", () => {
    let query = "h";
    const setQuery = vi.fn((next: string) => {
      query = next;
    });

    const { rerender } = renderPalette(query, setQuery);

    expect(parseCommandTextSpy).toHaveBeenCalled();
    const firstContext = parseCommandTextSpy.mock.calls.at(-1)![1];

    query = "hi";
    act(() => {
      rerender(
        <CommandPaletteContent sourceId="test-source" query={query} setQuery={setQuery} />
      );
    });

    const secondContext = parseCommandTextSpy.mock.calls.at(-1)![1];

    expect(secondContext).toBe(firstContext);
  });

  it("includes a node added after mount once the coalesced hook flushes", () => {
    const query = "hi";
    const setQuery = vi.fn();

    renderPalette(query, setQuery);

    act(() => {
      const brain = useGraphStore.getState().brain;
      brain.mutate.addNode("new-node", {
        id: "new-node",
        label: "Hidden Gem",
        type: "Entity",
        active: true,
      });
    });

    act(() => {
      vi.runAllTimers();
    });

    const lastContext = parseCommandTextSpy.mock.calls.at(-1)![1] as {
      entities: Array<{ id: string }>;
    };
    expect(lastContext.entities.some((e) => e.id === "new-node")).toBe(true);
  });
});
