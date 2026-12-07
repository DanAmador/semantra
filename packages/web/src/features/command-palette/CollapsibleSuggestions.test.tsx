// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { CollapsibleSuggestions } from "./CollapsibleSuggestions";

afterEach(cleanup);

const region = () => screen.getByTestId("row").closest<HTMLElement>("[data-region]")!.parentElement!;
const Region = ({ open, card = true }: { open: boolean; card?: boolean }) => (
  <CollapsibleSuggestions open={open} className="floats">
    <div data-region>
      <div data-testid="row" role="option" aria-selected="false" />
      {card ? <button type="button">Card</button> : null}
    </div>
  </CollapsibleSuggestions>
);

describe("CollapsibleSuggestions (#187)", () => {
  it("closed from the start: inert, hidden from readers, and still in the page to animate open", () => {
    render(<Region open={false} />);
    expect(region().hasAttribute("inert")).toBe(true);
    expect(region().getAttribute("aria-hidden")).toBe("true");
    expect(region().className).toContain("max-h-0");
    expect(region().className).toContain("floats");
    expect(screen.queryByRole("button", { name: "Card" })).toBeNull();
  });

  it("open: in reach at once, with no leftover attribute", () => {
    const { rerender } = render(<Region open={false} />);
    rerender(<Region open />);
    expect(region().hasAttribute("inert")).toBe(false);
    expect(region().hasAttribute("aria-hidden")).toBe(false);
    expect(region().className).toContain("max-h-[500px]");
    expect(screen.getByRole("button", { name: "Card" })).toBeTruthy();
  });

  it("closing collapses at once and goes out of reach a tick later", async () => {
    const { rerender } = render(<Region open />);
    rerender(<Region open={false} />);
    // The same render: collapsed, but a focus already on its way in can still land.
    expect(region().className).toContain("max-h-0");
    expect(region().hasAttribute("inert")).toBe(false);
    await waitFor(() => expect(region().hasAttribute("inert")).toBe(true));
    expect(region().getAttribute("aria-hidden")).toBe("true");
  });

  it("focus inside holds it open until the focus leaves", async () => {
    const { rerender } = render(<Region open />);
    const card = screen.getByRole("button", { name: "Card" });
    // The input's blur closes it, then the focus it handed over arrives.
    rerender(<Region open={false} />);
    act(() => card.focus());
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 20)));
    expect(region().className).toContain("max-h-[500px]");
    expect(region().hasAttribute("inert")).toBe(false);

    act(() => card.blur());
    expect(region().className).toContain("max-h-0");
    await waitFor(() => expect(region().hasAttribute("inert")).toBe(true));
  });

  it("closes when the control holding focus is removed, which fires no blur", async () => {
    const { rerender } = render(<Region open />);
    rerender(<Region open={false} />);
    act(() => screen.getByRole("button", { name: "Card" }).focus());
    expect(region().className).toContain("max-h-[500px]");

    rerender(<Region open={false} card={false} />);
    await waitFor(() => expect(region().className).toContain("max-h-0"));
    await waitFor(() => expect(region().hasAttribute("inert")).toBe(true));
  });
});
