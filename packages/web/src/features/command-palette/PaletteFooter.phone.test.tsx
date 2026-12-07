// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { PaletteFooter } from "./PaletteFooter";

import type { CommandCandidate } from "@/entities/query/command/text";
import { PHONE_QUERY } from "@/shared/hooks/useIsPhone";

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

const row = { id: "template-find", label: "Find", hint: "Search your sources", resolution: "fuzzy", commands: [] } as unknown as CommandCandidate;
const footer = () => (
  <PaletteFooter tabIsMeaningful power={false} setPower={() => undefined} activeSuggestion={row} activePicked={false} />
);

beforeEach(() => asPhone(false));
afterEach(() => {
  cleanup();
  window.matchMedia = realMatchMedia;
});

describe("PaletteFooter key legend", () => {
  it("names Tab where it does something on a desktop, and no other key", () => {
    render(footer());
    expect(document.body.textContent).not.toMatch(/Navigate|Run|Ask/);
    expect(document.body.textContent).toContain("Autocomplete");
    expect(document.body.textContent).toContain("Pick it with ↑↓ to run it.");
  });

  it("lists no key on a phone and keeps the Power button and the row's own line", () => {
    asPhone(true);
    render(footer());
    expect(document.body.textContent).not.toMatch(/Navigate|Run|Ask|Autocomplete|↑↓|⌘|Tab/);
    expect(screen.getByRole("button", { name: "Power mode" })).toBeTruthy();
    expect(screen.getByTestId("palette-footer-hint").textContent).toBe("Search your sources");
  });
});
