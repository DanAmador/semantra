// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

import { createOnClickCallbackFactory } from "@/features/interaction/adapters/pointerHandlers.click";
import type { ClickCallbackDeps } from "@/features/interaction/adapters/pointerHandlerTypes";
import { setHost } from "@/shared/host/currentHost";
import { browserHost } from "@/shared/host/browserHost";

let undo: (() => void) | undefined;
afterEach(() => undo?.());

describe("a click on a node only selects (owner, ticket 023)", () => {
  it.each([{}, { metaKey: true }, { ctrlKey: true }])("asks the host to open nothing for a click %o", (modifiers) => {
    const openNote = vi.fn();
    undo = setHost({ ...browserHost, kind: "obsidian", openNote });
    const dispatch = vi.fn();
    const deps = {
      dispatch,
      isCanvas: false,
      getTargetFromArgs: undefined,
      hitTestFn: () => ({ type: "node", id: "imported-v-abc:note.md" }),
      pointerSummaryRef: { current: new Map() },
    } as unknown as ClickCallbackDeps;
    createOnClickCallbackFactory(deps)()(new PointerEvent("click", { pointerId: 1, pointerType: "mouse", ...modifiers }));
    expect(dispatch).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ type: "selectEnd", target: expect.objectContaining({ id: "imported-v-abc:note.md" }) }));
    expect(openNote).not.toHaveBeenCalled();
  });
});
