// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { useQueryAuthoring } from "./useQueryAuthoring";

import type { QueryCommand } from "@/entities/query/command/queryCommand";

interface Row {
  id: string;
  runnable?: boolean;
}

const COMMANDS: QueryCommand[] = [{ family: "remote" } as unknown as QueryCommand];

const options = (candidates: Row[], extra: Partial<Parameters<typeof useQueryAuthoring<Row>>[0]> = {}) => ({
  candidates,
  getCommands: () => COMMANDS,
  isRunnable: (row: Row) => row.runnable !== false,
  onRun: () => {},
  selection: { index: 0, setIndex: () => {} },
  ...extra,
});

const arrowDown = { key: "ArrowDown", preventDefault: () => {} } as unknown as Parameters<
  ReturnType<typeof useQueryAuthoring<Row>>["onKeyDown"]
>[0];

afterEach(cleanup);

describe("useQueryAuthoring", () => {
  it("reads the caller's index and writes moves back to it, storing nothing of its own", () => {
    const setIndex = vi.fn();
    const { result } = renderHook(() =>
      useQueryAuthoring(
        options([{ id: "a" }, { id: "b" }, { id: "c" }], {
          selection: { index: 1, setIndex },
        })
      )
    );

    expect(result.current.selectedIndex).toBe(1);
    act(() => result.current.onKeyDown(arrowDown));
    expect(setIndex).toHaveBeenCalledWith(2);
    // The caller did not move its index, so neither did the hook: no shadow copy.
    expect(result.current.selectedIndex).toBe(1);
  });

  it("moves past a non-runnable candidate on ArrowDown", () => {
    const setIndex = vi.fn();
    const { result } = renderHook(() =>
      useQueryAuthoring(
        options([{ id: "a" }, { id: "b", runnable: false }, { id: "c" }], {
          selection: { index: 0, setIndex },
        })
      )
    );

    act(() => result.current.onKeyDown(arrowDown));
    expect(setIndex).toHaveBeenCalledWith(2);
  });

  it("runs the candidate at the caller's index on Enter", () => {
    const onRun = vi.fn();
    const { result } = renderHook(() =>
      useQueryAuthoring(
        options([{ id: "a" }, { id: "b" }], { onRun, selection: { index: 1, setIndex: vi.fn() } })
      )
    );

    act(() =>
      result.current.onKeyDown({
        key: "Enter",
        preventDefault: () => {},
      } as unknown as Parameters<typeof result.current.onKeyDown>[0])
    );
    expect(onRun).toHaveBeenCalledWith(COMMANDS, { id: "b" });
  });

  it("does not run a non-runnable candidate on Enter", () => {
    const onRun = vi.fn();
    const { result } = renderHook(() =>
      useQueryAuthoring(
        options([{ id: "a", runnable: false }], {
          onRun,
          selection: { index: 0, setIndex: vi.fn() },
        })
      )
    );

    act(() =>
      result.current.onKeyDown({
        key: "Enter",
        preventDefault: () => {},
      } as unknown as Parameters<typeof result.current.onKeyDown>[0])
    );
    expect(onRun).not.toHaveBeenCalled();
  });
});
