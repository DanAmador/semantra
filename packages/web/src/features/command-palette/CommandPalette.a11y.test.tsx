// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";


import { CommandPalette } from "./CommandPalette";
import { useCommandPaletteStore } from "./commandPaletteStore";

import { installCommandPaletteDom } from "@/shared/test/commandPaletteDom";

installCommandPaletteDom();

describe("CommandPalette a11y", () => {
  beforeEach(() => {
    useCommandPaletteStore.getState().close();
  });

  afterEach(() => {
    cleanup();
    useCommandPaletteStore.getState().close();
    vi.restoreAllMocks();
  });

  it("renders DialogContent with an accessible description (no Radix warning)", () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

    useCommandPaletteStore.getState().open({});
    render(<CommandPalette sourceId="test-source" />);

    expect(screen.getByRole("dialog").getAttribute("aria-describedby")).toBeTruthy();

    const radixComplaints = warnSpy.mock.calls.filter((args) =>
      String(args[0]).includes("Missing `Description`")
    );
    expect(radixComplaints).toHaveLength(0);
  });
});
