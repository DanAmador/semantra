// @vitest-environment jsdom
import { cleanup, render as renderBare } from "@testing-library/react";
import type { ReactElement } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { AddDataZone } from "./AddDataZone";

import { PHONE_QUERY } from "@/shared/hooks/useIsPhone";

const render = (ui: ReactElement) => renderBare(ui, { wrapper: MemoryRouter });

const realMatchMedia = window.matchMedia;
const asPhone = (phone: boolean) => {
  window.matchMedia = ((query: string) => ({
    matches: phone && query === PHONE_QUERY,
    media: query,
    onchange: null,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => false,
  })) as typeof window.matchMedia;
};

beforeEach(() => asPhone(false));
afterEach(() => {
  cleanup();
  window.matchMedia = realMatchMedia;
});

const picker = (container: HTMLElement) => container.querySelector("[data-graph-file-input]");

describe("AddDataZone on a phone (094)", () => {
  it("says nothing, and offers the picker on the Datasets face only", () => {
    const scene = render(<AddDataZone face="scene" />).container;
    expect(scene.querySelector("[data-add-data-zone]")!.textContent).not.toMatch(/drop|drag|Add data/i);
    expect(picker(scene)).not.toBeNull();
    cleanup();
    const library = render(<AddDataZone face="library" />).container;
    expect(library.querySelector("[data-add-data-zone]")!.textContent).toBe("");
    expect(picker(library)).toBeNull();
  });

  it("offers the Import button on both faces, with no words about dropping", () => {
    asPhone(true);
    const scene = render(<AddDataZone face="scene" />).container;
    expect(scene.textContent).not.toMatch(/drop|drag/i);
    expect(picker(scene)).not.toBeNull();
    cleanup();
    const library = render(<AddDataZone face="library" />).container;
    expect(library.textContent).not.toMatch(/drop|drag/i);
    expect(picker(library)).not.toBeNull();
    expect(library.textContent).toContain("Import");
  });
});
