// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CanvasMenu } from "./CanvasMenu";
import { MenuItem, SubMenu } from "./menuPrimitives";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store/graphStore";

const rect = (left: number, top: number, width: number, height: number): DOMRect =>
  ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) }) as DOMRect;

/** The Add row sits at `row`, its panel measures 150 x 90, in a 1024 x 768 window. */
const layout = (row: DOMRect) =>
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    if (this.getAttribute("aria-haspopup") === "menu") return row;
    if (this.getAttribute("role") === "menu" && this.getAttribute("aria-label") === "Add") return rect(0, 0, 150, 90);
    return rect(0, 0, 0, 0);
  });

const addMenu = () =>
  render(
    <div role="menu">
      <SubMenu label="Add">
        <MenuItem onClick={() => {}}>Gravity sink</MenuItem>
        <MenuItem onClick={() => {}}>Semantic sink</MenuItem>
      </SubMenu>
    </div>,
  );

const trigger = () => screen.getByRole("menuitem", { name: "Add" });
const panel = () => screen.queryByRole("menu", { name: "Add" });

beforeEach(() => {
  window.innerWidth = 1024;
  window.innerHeight = 768;
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("SubMenu (#148: the Add submenu ran off the right edge)", () => {
  it("opens to the right when it fits", () => {
    layout(rect(200, 100, 130, 30));
    addMenu();
    fireEvent.mouseEnter(trigger().parentElement!);
    expect(panel()?.getAttribute("data-placement")).toBe("right");
  });

  it("opens to the left when the right would run past the window's edge", () => {
    layout(rect(880, 100, 130, 30));
    addMenu();
    fireEvent.mouseEnter(trigger().parentElement!);
    expect(panel()?.getAttribute("data-placement")).toBe("left");
  });

  it("moves up to stay above the window's bottom edge", () => {
    layout(rect(200, 720, 130, 30));
    addMenu();
    fireEvent.mouseEnter(trigger().parentElement!);
    expect(panel()?.style.top).toBe(`-${720 + 90 - (768 - 8)}px`);
  });

  it("opens from the keyboard on its first item, and ← goes back to the row", () => {
    layout(rect(200, 100, 130, 30));
    addMenu();
    trigger().focus();
    fireEvent.keyDown(trigger(), { key: "ArrowRight" });
    expect(document.activeElement).toBe(screen.getByRole("menuitem", { name: "Gravity sink" }));
    fireEvent.keyDown(document.activeElement!, { key: "ArrowLeft" });
    expect(panel()).toBeNull();
    expect(document.activeElement).toBe(trigger());
  });

  it("opens on a click, for a pointer without hover", () => {
    layout(rect(200, 100, 130, 30));
    addMenu();
    fireEvent.click(trigger());
    expect(trigger().getAttribute("aria-expanded")).toBe("true");
  });
});

describe("the canvas menu's Add", () => {
  it("offers no Node, which did nothing (#148 H7)", () => {
    useGraphStore.setState({ brain: createGraphologyBrain() });
    layout(rect(200, 100, 130, 30));
    render(<CanvasMenu worldPosition={{ x: 0, y: 0, z: 0 }} screenPosition={{ x: 0, y: 0 }} onClose={() => {}} />);
    fireEvent.click(trigger());
    const items = Array.from(panel()!.querySelectorAll('[role="menuitem"]'), (item) => item.textContent);
    expect(items).toEqual(["Gravity sink", "Semantic sink"]);
  });
});
