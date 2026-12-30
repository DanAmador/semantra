// @vitest-environment jsdom
// #187 (audit L7): Radix returns focus through a DialogTrigger. A dialog opened from state (a
// store, a shortcut, a menu row, a conditional mount) has none, and used to leave focus on <body>.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState, type ReactNode } from "react";
import { afterEach, describe, expect, it } from "vitest";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from "./alert-dialog";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "./dialog";
import { Popover, PopoverContent, PopoverTrigger } from "./popover";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "./sheet";

afterEach(cleanup);

const RenameDialog = ({
  open,
  onOpenChange,
  onCloseAutoFocus,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCloseAutoFocus?: (event: Event) => void;
}) => (
  <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogContent onCloseAutoFocus={onCloseAutoFocus}>
      <DialogTitle>Rename</DialogTitle>
      <DialogDescription>Give it a name.</DialogDescription>
      <button type="button" onClick={() => onOpenChange(false)}>
        Cancel
      </button>
    </DialogContent>
  </Dialog>
);

/** A dialog opened from state, the way the Scene toolbar opens Share and the `?` key the cheatsheet. */
const OpenedFromState = ({ keepMounted, children }: { keepMounted: boolean; children?: ReactNode }) => {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Rename it
      </button>
      {children}
      {keepMounted || open ? <RenameDialog open={open} onOpenChange={setOpen} /> : null}
    </>
  );
};

/** A keyboard activation: the button has focus when its click runs. */
const press = (button: HTMLElement) => {
  button.focus();
  fireEvent.click(button);
};

const CLOSERS: readonly [string, () => void][] = [
  ["Cancel", () => fireEvent.click(screen.getByRole("button", { name: "Cancel" }))],
  ["Escape", () => fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" })],
  ["the close button", () => fireEvent.click(screen.getByRole("button", { name: "Close" }))],
];

describe("Dialog, opened without a DialogTrigger", () => {
  describe.each([
    ["mounted only while open", false],
    ["kept mounted", true],
  ])("%s", (_name, keepMounted) => {
    it.each(CLOSERS)("returns focus to its opener after %s", async (_closer, close) => {
      render(<OpenedFromState keepMounted={keepMounted} />);
      const opener = screen.getByRole("button", { name: "Rename it" });
      press(opener);
      await waitFor(() => expect(screen.getByRole("dialog").contains(document.activeElement)).toBe(true));

      close();
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      await waitFor(() => expect(document.activeElement).toBe(opener));
    });
  });

  it("returns focus to the button of the menu its opener was a row of, once that menu has closed", async () => {
    const FromMenu = () => {
      const [open, setOpen] = useState(false);
      return (
        <>
          <Popover>
            <PopoverTrigger>View</PopoverTrigger>
            <PopoverContent aria-label="View options">
              <button type="button" onClick={() => setOpen(true)}>
                Rename it
              </button>
            </PopoverContent>
          </Popover>
          {open ? <RenameDialog open={open} onOpenChange={setOpen} /> : null}
        </>
      );
    };
    render(<FromMenu />);
    const menuButton = screen.getByRole("button", { name: "View" });
    press(menuButton);
    press(screen.getByRole("button", { name: "Rename it" }));
    // The modal dialog takes focus, which closes the menu and takes the row with it.
    await waitFor(() => expect(screen.queryByRole("button", { name: "Rename it" })).toBeNull());

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(document.activeElement).toBe(menuButton));
  });

  it("leaves focus to a handler that places it itself", async () => {
    const Elsewhere = () => {
      const [open, setOpen] = useState(false);
      return (
        <>
          <button type="button" onClick={() => setOpen(true)}>
            Rename it
          </button>
          <button type="button">Next step</button>
          <RenameDialog
            open={open}
            onOpenChange={setOpen}
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              screen.getByRole("button", { name: "Next step" }).focus();
            }}
          />
        </>
      );
    };
    render(<Elsewhere />);
    press(screen.getByRole("button", { name: "Rename it" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "Next step" })));
  });
});

describe("AlertDialog, opened without an AlertDialogTrigger", () => {
  const DeleteFromState = () => {
    const [open, setOpen] = useState(false);
    return (
      <>
        <button type="button" onClick={() => setOpen(true)}>
          Delete Workspace
        </button>
        <AlertDialog open={open} onOpenChange={setOpen}>
          <AlertDialogContent>
            <AlertDialogTitle>Delete this Workspace?</AlertDialogTitle>
            <AlertDialogDescription>It cannot be brought back.</AlertDialogDescription>
            <AlertDialogCancel>Keep it</AlertDialogCancel>
            <AlertDialogAction variant="destructive">Delete</AlertDialogAction>
          </AlertDialogContent>
        </AlertDialog>
      </>
    );
  };

  it.each([
    ["its cancel button", () => fireEvent.click(screen.getByRole("button", { name: "Keep it" }))],
    ["Escape", () => fireEvent.keyDown(screen.getByRole("alertdialog"), { key: "Escape" })],
  ])("returns focus to its opener after %s", async (_closer, close) => {
    render(<DeleteFromState />);
    const opener = screen.getByRole("button", { name: "Delete Workspace" });
    press(opener);
    await waitFor(() => expect(screen.getByRole("alertdialog").contains(document.activeElement)).toBe(true));

    close();
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(opener));
  });
});

describe("Modal veils darken in both themes", () => {
  const findOverlay = () => {
    const overlays = Array.from(document.querySelectorAll<HTMLElement>('[data-state="open"]')).filter((el) =>
      el.className.includes("fixed inset-0"),
    );
    expect(overlays.length).toBeGreaterThan(0);
    return overlays[0]!;
  };

  it("Dialog overlay does not use the text colour (bg-foreground)", () => {
    render(
      <Dialog open>
        <DialogContent>
          <DialogTitle>Share</DialogTitle>
          <DialogDescription>Share this scene.</DialogDescription>
        </DialogContent>
      </Dialog>,
    );
    const overlay = findOverlay();
    expect(overlay.className).not.toContain("bg-foreground");
    expect(overlay.className).toMatch(/\bbg-black\/\d+/);
  });

  it("AlertDialog overlay does not use the text colour (bg-foreground)", () => {
    render(
      <AlertDialog open>
        <AlertDialogContent>
          <AlertDialogTitle>Delete?</AlertDialogTitle>
          <AlertDialogDescription>Cannot be undone.</AlertDialogDescription>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction>Delete</AlertDialogAction>
        </AlertDialogContent>
      </AlertDialog>,
    );
    const overlay = findOverlay();
    expect(overlay.className).not.toContain("bg-foreground");
    expect(overlay.className).toMatch(/\bbg-black\/\d+/);
  });

  it("Sheet overlay does not use the text colour (bg-foreground)", () => {
    render(
      <Sheet open>
        <SheetContent>
          <SheetTitle>Details</SheetTitle>
          <SheetDescription>More info.</SheetDescription>
        </SheetContent>
      </Sheet>,
    );
    const overlay = findOverlay();
    expect(overlay.className).not.toContain("bg-foreground");
    expect(overlay.className).toMatch(/\bbg-black\/\d+/);
  });
});
