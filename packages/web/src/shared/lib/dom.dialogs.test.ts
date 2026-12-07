// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";

import { isInsideDialog, isModalDialogOpen } from "./dom";

/**
 * One answer to "is a dialog open, or was this key pressed in one?" (#196 review): an AlertDialog's
 * role is `alertdialog`, and the Scene's Escape rows, the right dock's and the palette's `/` row
 * each kept their own copy that knew only `dialog`.
 */

const add = (role: string, open: boolean) => {
  const element = document.createElement("div");
  element.setAttribute("role", role);
  if (open) element.setAttribute("data-state", "open");
  const control = document.createElement("button");
  element.appendChild(control);
  document.body.appendChild(element);
  return control;
};

afterEach(() => {
  document.body.innerHTML = "";
});

describe("isModalDialogOpen", () => {
  it("is false with nothing open, and with a non-modal panel that has no open state", () => {
    expect(isModalDialogOpen()).toBe(false);
    add("dialog", false);
    expect(isModalDialogOpen()).toBe(false);
  });

  it("is true while a Dialog or an AlertDialog is open", () => {
    add("dialog", true);
    expect(isModalDialogOpen()).toBe(true);
    document.body.innerHTML = "";
    add("alertdialog", true);
    expect(isModalDialogOpen()).toBe(true);
  });
});

describe("isInsideDialog", () => {
  it("knows a key pressed in a dialog of either kind, modal or not", () => {
    expect(isInsideDialog(add("dialog", false))).toBe(true);
    expect(isInsideDialog(add("alertdialog", true))).toBe(true);
  });

  it("is false outside every dialog, and for no target", () => {
    const outside = document.createElement("button");
    document.body.appendChild(outside);
    expect(isInsideDialog(outside)).toBe(false);
    expect(isInsideDialog(null)).toBe(false);
  });
});
