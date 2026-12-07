import { beforeEach, describe, expect, it } from "vitest";

import { useCommandPaletteStore } from "./commandPaletteStore";

describe("commandPaletteStore descriptor mode (UX5-M1)", () => {
  beforeEach(() => {
    useCommandPaletteStore.getState().close();
  });

  it("setDescriptorId sets and clears the active descriptor", () => {
    useCommandPaletteStore.getState().setDescriptorId("structural-rag");
    expect(useCommandPaletteStore.getState().descriptorId).toBe("structural-rag");
    useCommandPaletteStore.getState().setDescriptorId(null);
    expect(useCommandPaletteStore.getState().descriptorId).toBeNull();
  });

  it("close resets the active descriptor", () => {
    useCommandPaletteStore.getState().setDescriptorId("effect-all");
    useCommandPaletteStore.getState().close();
    expect(useCommandPaletteStore.getState().descriptorId).toBeNull();
  });

  it("open resets descriptorId and leaves the built-in mode channel intact", () => {
    useCommandPaletteStore.getState().setDescriptorId("effect-all");
    useCommandPaletteStore.getState().open({ mode: "path" });
    // A descriptor mode never rides an `open({ mode })`; the slot channel wins.
    expect(useCommandPaletteStore.getState().descriptorId).toBeNull();
    expect(useCommandPaletteStore.getState().mode).toBe("path");
  });

  it("toggle resets the active descriptor", () => {
    useCommandPaletteStore.getState().setDescriptorId("structural-embedding");
    useCommandPaletteStore.getState().toggle();
    expect(useCommandPaletteStore.getState().descriptorId).toBeNull();
  });
});
