// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const openPanel = vi.fn();
vi.mock("@/features/scene/dock/panelCommands", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/features/scene/dock/panelCommands")>()),
  openPanel: (...args: unknown[]) => openPanel(...args),
}));

import { CommandPaletteContent } from "./CommandPalette";

import { usePlannerStore } from "@/features/query-planner/plannerStore";
import { installCommandPaletteDom } from "@/shared/test/commandPaletteDom";

installCommandPaletteDom();

describe("asking from the palette", () => {
  beforeEach(() => {
    openPanel.mockClear();
    usePlannerStore.setState({ draft: null });
  });
  afterEach(cleanup);

  it.each([
    ["⌘↵", () => fireEvent.keyDown(screen.getByLabelText("Query composer"), { key: "Enter", metaKey: true })],
    ["the Ask button", () => fireEvent.mouseDown(screen.getByRole("button", { name: "Ask in plain words" }))],
  ])("%s hands the question to the Ask Panel and closes the palette", (_name, press) => {
    const onClose = vi.fn();
    const setQuery = vi.fn();
    render(<CommandPaletteContent sourceId="s" query="why did it crash" setQuery={setQuery} onClose={onClose} />);
    press();
    expect(usePlannerStore.getState().draft).toBe("why did it crash");
    expect(openPanel).toHaveBeenCalledWith("ask");
    expect(setQuery).toHaveBeenCalledWith("");
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
