import { afterEach, describe, expect, it } from "vitest";

import { paletteActions } from "./actionRows";

import { useQueryHistoryStore } from "@/features/interaction/state/queryHistoryStore";
import { browserHost } from "@/shared/host/browserHost";
import { setHost } from "@/shared/host/currentHost";

const undoKeys = (apple?: boolean): string | undefined => {
  const undoHost = setHost({ ...browserHost, apple });
  try {
    return paletteActions().find(({ id }) => id === "undo")?.keys;
  } finally {
    undoHost();
  }
};

describe("an action's key", () => {
  const before = useQueryHistoryStore.getState();
  afterEach(() => useQueryHistoryStore.setState(before));

  it("is the host's own spelling, and both where the host does not say", () => {
    useQueryHistoryStore.setState({ past: [{} as never], busy: false });
    expect(undoKeys(true)).toBe("⌘Z");
    expect(undoKeys(false)).toBe("Ctrl+Z");
    expect(undoKeys()).toBe("⌘Z / Ctrl+Z");
  });
});
