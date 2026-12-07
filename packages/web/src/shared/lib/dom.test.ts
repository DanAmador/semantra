// @vitest-environment jsdom
import { describe, expect, it } from "vitest";

import { inertWhen, isEditableTarget, isInsideKeyOwner, isInsidePanel } from "./dom";

const el = (tagName: string, contentEditable = false) =>
  ({ tagName, isContentEditable: contentEditable }) as unknown as HTMLElement;

describe("isEditableTarget", () => {
  it("returns false for null", () => {
    expect(isEditableTarget(null)).toBe(false);
  });

  it("returns true for input/textarea/contenteditable", () => {
    expect(isEditableTarget(el("INPUT"))).toBe(true);
    expect(isEditableTarget(el("TEXTAREA"))).toBe(true);
    expect(isEditableTarget(el("DIV", true))).toBe(true);
  });

  it("returns true for a select, whose letters pick an option (#202)", () => {
    expect(isEditableTarget(el("SELECT"))).toBe(true);
  });

  it("returns false for non-editable elements", () => {
    expect(isEditableTarget(el("DIV"))).toBe(false);
    expect(isEditableTarget(el("BUTTON"))).toBe(false);
  });
});

describe("inertWhen", () => {
  it("adds a plain `inert` attribute only while hidden", () => {
    expect(inertWhen(true)).toEqual({ inert: "" });
    expect(inertWhen(false)).toEqual({});
  });
});

describe("isInsidePanel and isInsideKeyOwner (R15)", () => {
  const build = () => {
    document.body.innerHTML = `
      <section data-semantra-panel="x"><input id="in-panel"/></section>
      <div role="dialog"><button id="in-dialog"></button></div>
      <div role="menu"><button id="in-menu" role="menuitem"></button></div>
      <button id="bare"></button>`;
    return {
      panel: document.getElementById("in-panel"),
      dialog: document.getElementById("in-dialog"),
      bare: document.getElementById("bare"),
      menu: document.getElementById("in-menu"),
    };
  };

  it("sees a Panel only for a target inside [data-semantra-panel]", () => {
    const { panel, dialog, bare } = build();
    expect(isInsidePanel(panel)).toBe(true);
    expect(isInsidePanel(dialog)).toBe(false);
    expect(isInsidePanel(bare)).toBe(false);
    expect(isInsidePanel(null)).toBe(false);
  });

  it("owns keys inside a Panel or a dialog, never on a bare element", () => {
    const { panel, dialog, bare } = build();
    expect(isInsideKeyOwner(panel)).toBe(true);
    expect(isInsideKeyOwner(dialog)).toBe(true);
    expect(isInsideKeyOwner(bare)).toBe(false);
  });

  it("owns keys inside a menu (098)", () => {
    expect(isInsideKeyOwner(build().menu)).toBe(true);
  });
});
