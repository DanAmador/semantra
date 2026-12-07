// @vitest-environment jsdom
// PG5 item 2 / PG-final-fixes finding 1: inside the path builder, Escape must step out to
// text mode first and only close the whole palette on a SECOND press. Radix's
// DismissableLayer intercepts Escape on `document` in the capture phase (before any
// per-keystroke handler inside the composer runs), so without the Dialog's own
// `onEscapeKeyDown` performing the step-back directly, the first Escape would either
// dismiss the entire palette, or (the regression this pins) merely suppress that dismiss
// and do nothing — which is what happened whenever focus was on a focusable non-input
// control in the path builder (e.g. the "↵ Review path" button), since PathComposer's own
// Escape handlers live only on its `<input>` elements.
//
// PG9 generalized the same fix to `"neighbor"` mode (NeighborComposer has the identical
// focus-dependent hole via its own `<input>`-only Escape handler): the guard is now a null
// check rather than a `"path"` check, so any composer mode steps back on the first Escape,
// with the two composers performing their own distinct resets (path clears pathSeed too;
// neighbor does not, since the seed isn't neighbor state).
//
// `handlePaletteEscapeKeyDown` is the real production decision-and-action used by
// `CommandPalette`'s `onEscapeKeyDown`; these tests call it directly (no reimplementation)
// so a regression to "only preventDefault, never reset mode" fails here. The
// Dialog-integration tests below use a minimal child on purpose — they are about Radix's
// capture-phase Escape, not the palette's contents. (Mounting the full `<CommandPalette>`
// used to hang the runner; that defect is fixed — see CommandPalette.mount.test.tsx.)
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { handlePaletteEscapeKeyDown } from "./CommandPalette";
import { useCommandPaletteStore } from "./commandPaletteStore";

import { installCommandPaletteDom } from "@/shared/test/commandPaletteDom";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/shared/ui";

installCommandPaletteDom();

describe("handlePaletteEscapeKeyDown (PG-final-fixes finding 1)", () => {
  it("in path mode: prevents default and resets mode + pathSeed (the real step-back, not just suppression)", () => {
    const preventDefault = vi.fn();
    const setMode = vi.fn();
    const setPathSeed = vi.fn();

    handlePaletteEscapeKeyDown({ preventDefault }, "path", { setMode, setPathSeed });

    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(setMode).toHaveBeenCalledWith(null);
    expect(setPathSeed).toHaveBeenCalledWith(null);
  });

  it("in neighbor mode (PG9): prevents default and resets mode only, leaving pathSeed untouched", () => {
    const preventDefault = vi.fn();
    const setMode = vi.fn();
    const setPathSeed = vi.fn();

    handlePaletteEscapeKeyDown({ preventDefault }, "neighbor", { setMode, setPathSeed });

    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(setMode).toHaveBeenCalledWith(null);
    expect(setPathSeed).not.toHaveBeenCalled();
  });

  it("outside any mode (plain text): does nothing, so Escape closes the palette immediately", () => {
    const preventDefault = vi.fn();
    const setMode = vi.fn();
    const setPathSeed = vi.fn();

    handlePaletteEscapeKeyDown({ preventDefault }, null, { setMode, setPathSeed });

    expect(preventDefault).not.toHaveBeenCalled();
    expect(setMode).not.toHaveBeenCalled();
    expect(setPathSeed).not.toHaveBeenCalled();
  });
});

/** The exact Dialog + `onEscapeKeyDown` shape `CommandPalette` renders, wired to the real
 *  `handlePaletteEscapeKeyDown`, with a minimal child standing in for `CommandPaletteContent`
 *  (which is unmountable under vitest). Focus never matters here — that's the point: the
 *  handler resets `mode` itself regardless of which element (input, button, or none) had
 *  focus when Escape fired. */
const Harness = () => {
  const isOpen = useCommandPaletteStore((s) => s.isOpen);
  const close = useCommandPaletteStore((s) => s.close);
  const mode = useCommandPaletteStore((s) => s.mode);
  const setMode = useCommandPaletteStore((s) => s.setMode);
  const setPathSeed = useCommandPaletteStore((s) => s.setPathSeed);
  const onOpenChange = (next: boolean) => {
    if (!next) close();
  };
  const handleEscapeKeyDown = (event: KeyboardEvent) => {
    handlePaletteEscapeKeyDown(event, mode, { setMode, setPathSeed });
  };

  return (
    <Dialog open={isOpen} onOpenChange={onOpenChange}>
      <DialogContent onEscapeKeyDown={handleEscapeKeyDown}>
        <DialogTitle className="sr-only">Command palette</DialogTitle>
        <DialogDescription className="sr-only">Harness</DialogDescription>
        <div>path builder stand-in</div>
      </DialogContent>
    </Dialog>
  );
};

describe("CommandPalette Dialog — path builder Escape (PG5 item 2)", () => {
  afterEach(() => {
    cleanup();
    useCommandPaletteStore.getState().close();
  });

  it("first Escape steps out of the path builder without closing the palette; second Escape closes it", () => {
    useCommandPaletteStore.getState().open({ mode: "path", pathSeed: ["a", "b"] });
    render(<Harness />);

    expect(screen.getByRole("dialog")).toBeTruthy();

    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });

    // The real handler performed the step-back itself (mode + pathSeed reset, mirroring
    // PathComposer's own `onExit`) — nothing here forces state, unlike the old harness.
    expect(useCommandPaletteStore.getState().mode).toBeNull();
    expect(useCommandPaletteStore.getState().pathSeed).toBeNull();
    expect(useCommandPaletteStore.getState().isOpen).toBe(true);
    expect(screen.getByRole("dialog")).toBeTruthy();

    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });

    // Now in text mode: the second Escape falls through to Radix's default dismiss.
    expect(useCommandPaletteStore.getState().isOpen).toBe(false);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("closes on the first Escape when no path builder is open", () => {
    useCommandPaletteStore.getState().open();
    render(<Harness />);

    expect(screen.getByRole("dialog")).toBeTruthy();
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });

    expect(useCommandPaletteStore.getState().isOpen).toBe(false);
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
