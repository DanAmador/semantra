// @vitest-environment jsdom
import { render, screen, cleanup } from "@testing-library/react";
import { Plus } from "lucide-react";
import { afterEach, describe, expect, it } from "vitest";

import { IconButton } from "./icon-button";

afterEach(cleanup);

describe("IconButton", () => {
  it("wires the required label to aria-label and the native title tooltip", () => {
    render(<IconButton icon={Plus} label="Add item" />);
    const button = screen.getByRole("button", { name: "Add item" });
    expect(button.getAttribute("aria-label")).toBe("Add item");
    expect(button.getAttribute("title")).toBe("Add item");
  });

  it.each([
    ["xs", "h-5", "w-5"],
    ["sm", "h-6", "w-6"],
    ["md", "h-7", "w-7"],
  ] as const)("applies the %s size classes", (size, height, width) => {
    render(<IconButton icon={Plus} label="Add item" size={size} />);
    const button = screen.getByRole("button", { name: "Add item" });
    expect(button.className).toContain(height);
    expect(button.className).toContain(width);
    expect(button.className).toContain("p-0");
  });

  it("defaults to rounded-md and switches to rounded-full with the round escape hatch", () => {
    const { rerender } = render(<IconButton icon={Plus} label="Add item" />);
    let button = screen.getByRole("button", { name: "Add item" });
    expect(button.className).toContain("rounded-md");

    rerender(<IconButton icon={Plus} label="Add item" round />);
    button = screen.getByRole("button", { name: "Add item" });
    expect(button.className).toContain("rounded-full");
  });

  it("applies the dominant hover pattern for the default tone", () => {
    render(<IconButton icon={Plus} label="Add item" />);
    const button = screen.getByRole("button", { name: "Add item" });
    expect(button.className).toContain("text-muted-foreground");
    expect(button.className).toContain("hover:text-foreground");
    expect(button.className).toContain("hover:bg-foreground/10");
  });

  it("switches to the primary tint when active", () => {
    render(<IconButton icon={Plus} label="Add item" active />);
    const button = screen.getByRole("button", { name: "Add item" });
    expect(button.className).toContain("bg-primary/15");
  });

  it("respects an explicit title override without dropping the aria-label", () => {
    render(<IconButton icon={Plus} label="Add item" title="Custom tooltip" />);
    const button = screen.getByRole("button", { name: "Add item" });
    expect(button.getAttribute("aria-label")).toBe("Add item");
    expect(button.getAttribute("title")).toBe("Custom tooltip");
  });
});
