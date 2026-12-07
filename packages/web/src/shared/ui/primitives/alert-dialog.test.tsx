// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "./alert-dialog";

afterEach(cleanup);

const renderConfirm = (onDelete: () => void) =>
  render(
    <AlertDialog>
      <AlertDialogTrigger>Delete Account</AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Delete your Account?</AlertDialogTitle>
          <AlertDialogDescription>Your saved Workspaces go with it.</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Keep Account</AlertDialogCancel>
          <AlertDialogAction variant="destructive" onClick={onDelete}>
            Delete Account
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>,
  );

// Added for delete confirmations (#178, audit section 2; design.md: the button says what it does).
describe("AlertDialog", () => {
  it("asks before a destructive action, named by its title and described by its sentence", () => {
    const onDelete = vi.fn();
    renderConfirm(onDelete);
    fireEvent.click(screen.getByRole("button", { name: "Delete Account" }));

    const dialog = screen.getByRole("alertdialog", { name: "Delete your Account?" });
    expect(dialog.getAttribute("aria-describedby")).toBe(screen.getByText("Your saved Workspaces go with it.").id);
    const confirm = screen.getAllByRole("button", { name: "Delete Account" }).find((button) => dialog.contains(button))!;
    expect(confirm.className).toContain("bg-destructive");

    fireEvent.click(confirm);
    expect(onDelete).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("closes without acting from its cancel button", () => {
    const onDelete = vi.fn();
    renderConfirm(onDelete);
    fireEvent.click(screen.getByRole("button", { name: "Delete Account" }));
    fireEvent.click(screen.getByRole("button", { name: "Keep Account" }));
    expect(onDelete).not.toHaveBeenCalled();
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });
});
