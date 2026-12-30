// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { PageError } from "./PageError";
import { Button } from "./primitives/button";

afterEach(cleanup);

describe("PageError", () => {
  it("renders what happened, one primary button, and one way back in an alert", () => {
    const onRetry = vi.fn();
    render(
      <PageError
        title="This page stopped working."
        description="The Scene is untouched. Try the page again, or go back."
        action={
          <Button type="button" onClick={onRetry}>
            Retry
          </Button>
        }
        back={
          <Button asChild variant="outline">
            <a href="/scene">Open the Scene</a>
          </Button>
        }
      />,
    );

    const alert = screen.getByRole("alert");
    expect(alert.hasAttribute("data-page-error")).toBe(true);
    expect(within(alert).getByRole("heading", { level: 2, name: "This page stopped working." })).toBeTruthy();
    expect(within(alert).getByText("The Scene is untouched. Try the page again, or go back.")).toBeTruthy();
    fireEvent.click(within(alert).getByRole("button", { name: "Retry" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(within(alert).getByRole("link", { name: "Open the Scene" }).getAttribute("href")).toBe("/scene");
  });

  it("supports centred screen, fill, and overlay layouts and optional status role", () => {
    const { container, rerender } = render(
      <PageError layout="screen" role="status" title="Semantra was updated." note="Reloading in a moment." />,
    );
    expect(screen.getByRole("status")).toBeTruthy();
    expect(screen.getByText("Reloading in a moment.")).toBeTruthy();
    expect(container.firstElementChild?.className).toContain("h-screen");

    rerender(<PageError layout="overlay" title="The scene controls stopped working." />);
    expect(container.firstElementChild?.className).toContain("absolute inset-0");
    expect(screen.getByRole("alert").className).toContain("pointer-events-auto");
  });
});
