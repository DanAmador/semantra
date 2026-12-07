// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { PathComposer } from "./PathComposer";

import { PHONE_QUERY } from "@/shared/hooks/useIsPhone";
import { installCommandPaletteDom } from "@/shared/test/commandPaletteDom";
import { Command } from "@/shared/ui";

installCommandPaletteDom();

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

const renderComposer = () =>
  render(
    <Command>
      <PathComposer
        sourceId="wd-1"
        connectorId={"wikidata" as never}
        localEntities={[{ id: "Q7259", label: "Ada Lovelace" }]}
        connectorSearch={undefined}
        onExit={vi.fn()}
        onClose={vi.fn()}
      />
    </Command>
  );

const KEYS = /Enter|Tab|Shift|↵|↑↓|⌫/;

beforeEach(() => asPhone(false));
afterEach(() => {
  cleanup();
  window.matchMedia = realMatchMedia;
});

describe("PathComposer hint on a phone (ticket 087)", () => {
  it("names the keys on a desktop", () => {
    renderComposer();
    expect(document.body.textContent).toContain("Enter to go to the target");
  });

  it("names no key on a phone and says what a tap does", () => {
    asPhone(true);
    renderComposer();
    expect(document.body.textContent).not.toMatch(KEYS);
    expect(document.body.textContent).toContain("Tap a name to set the start");
  });

  it("keeps the target step and the empty-list line key-free on a phone", () => {
    asPhone(true);
    renderComposer();
    fireEvent.change(screen.getByPlaceholderText(/From entity/), { target: { value: "Ada" } });
    fireEvent.click(screen.getByText("Ada Lovelace"));
    expect(document.body.textContent).toContain("Tap a name to find the path");
    expect(document.body.textContent).not.toMatch(KEYS);
  });
});
