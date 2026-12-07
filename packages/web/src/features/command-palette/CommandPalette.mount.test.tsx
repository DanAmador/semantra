// @vitest-environment jsdom
// PG10: mounting the real, exported `<CommandPalette>` (Dialog wrapper + the whole
// `CommandPaletteContent` tree) used to spin the vitest worker forever — see
// `useRemoteQueryProposal.stability.test.tsx` for the root cause and its guard. These are the
// integration tests that were impossible to write until then: they mount the actual component
// and assert the wrapper's own contract (dialog identity, the composer it hosts, autoFocus
// wiring, and the closed state), not a hand-built stand-in.
//
// These cases are the *payoff* of the hang fix, not its guard: they use the stable hoisted
// `sources` mock below, so they would pass even if the loop came back. What pins the fix is
// `useRemoteQueryProposal.stability.test.tsx` (the root-cause probe) plus
// `CommandPalette.a11y.test.tsx`, whose deliberately un-memoized `useSources` mock is the
// pathological caller that used to hang. Do not delete either believing this file covers them.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CommandPalette } from "./CommandPalette";
import { useCommandPaletteStore } from "./commandPaletteStore";

import { useSceneCommandPaletteShortcut } from "@/features/scene/hooks/useSceneCommandPaletteShortcut";
import { installCommandPaletteDom } from "@/shared/test/commandPaletteDom";

installCommandPaletteDom();

describe("CommandPalette (full mount)", () => {
  beforeEach(() => {
    useCommandPaletteStore.getState().close();
  });

  afterEach(() => {
    cleanup();
    useCommandPaletteStore.getState().close();
    vi.restoreAllMocks();
  });

  it("renders nothing while the store is closed", () => {
    render(<CommandPalette sourceId="test-source" />);

    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("renders a named dialog hosting the query composer once opened", () => {
    useCommandPaletteStore.getState().open({});
    render(<CommandPalette sourceId="test-source" />);

    expect(screen.getByRole("dialog", { name: "Command palette" })).toBeTruthy();
    expect(screen.getByRole("textbox", { name: "Query composer" })).toBeTruthy();
  });

  it("moves focus into the composer on open (the wrapper's autoFocus wiring)", async () => {
    useCommandPaletteStore.getState().open({});
    render(<CommandPalette sourceId="test-source" />);

    const composer = screen.getByRole("textbox", { name: "Query composer" });
    await waitFor(() => {
      expect(document.activeElement).toBe(composer);
    });
  });

  // Ticket 071, fix round 1: Cmd-K is global, so pressed in the pop-up's own focused textarea it
  // closes the pop-up (the row says "Open or close").
  it("closes on Cmd-K pressed in its own focused composer", async () => {
    const Shortcut = () => {
      useSceneCommandPaletteShortcut();
      return null;
    };
    useCommandPaletteStore.getState().open({});
    render(
      <>
        <Shortcut />
        <CommandPalette sourceId="test-source" />
      </>,
    );
    const composer = screen.getByRole("textbox", { name: "Query composer" });
    await waitFor(() => expect(document.activeElement).toBe(composer));

    fireEvent.keyDown(composer, { key: "k", metaKey: true });

    expect(useCommandPaletteStore.getState().isOpen).toBe(false);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });
});
