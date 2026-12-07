// @vitest-environment jsdom
// Ticket 087: on a fresh load the card's composer is mounted in a panel that is still hidden, where the
// first focus() does nothing. The composer retries until it lands, and never takes focus off a field
// the person picked in the meantime.
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { CommandPaletteContent } from "./CommandPalette";

import { installCommandPaletteDom } from "@/shared/test/commandPaletteDom";

installCommandPaletteDom();

/** `refuse` focus() calls on the composer do nothing, as on an element inside `visibility:hidden`. */
const refuseComposerFocus = (refuse: number) => {
  const real = HTMLTextAreaElement.prototype.focus;
  let calls = 0;
  vi.spyOn(HTMLTextAreaElement.prototype, "focus").mockImplementation(function (this: HTMLTextAreaElement, options) {
    calls += 1;
    if (calls > refuse) real.call(this, options);
  });
  return () => calls;
};

const mount = () =>
  render(
    <>
      <input aria-label="Elsewhere" />
      {/* eslint-disable-next-line jsx-a11y/no-autofocus -- the prop under test */}
      <CommandPaletteContent sourceId="s" query="" setQuery={() => undefined} onClose={() => undefined} autoFocus inline />
    </>
  );

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("CommandPaletteContent autoFocus retry (ticket 087)", () => {
  it("lands the focus on a later attempt when the first one does nothing", async () => {
    const calls = refuseComposerFocus(2);
    mount();
    const composer = screen.getByRole("textbox", { name: "Query composer" });
    await waitFor(() => expect(document.activeElement).toBe(composer), { timeout: 1500 });
    expect(calls()).toBe(3);
  });

  it("stops retrying once the person has focused something else", async () => {
    const calls = refuseComposerFocus(Infinity);
    mount();
    const composer = screen.getByRole("textbox", { name: "Query composer" });
    await waitFor(() => expect(calls()).toBeGreaterThanOrEqual(1), { timeout: 500 });
    const elsewhere = screen.getByLabelText("Elsewhere");
    elsewhere.focus();
    const callsThen = calls();
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(document.activeElement).toBe(elsewhere);
    expect(document.activeElement).not.toBe(composer);
    expect(calls()).toBe(callsThen);
  });
});
