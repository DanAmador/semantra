// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { Controls } from "./Controls";

import { browserHost } from "@/shared/host/browserHost";
import { setHost } from "@/shared/host/currentHost";

if (typeof globalThis.ResizeObserver === "undefined") {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

afterEach(cleanup);

describe("Physics Controls", () => {
  it("shows three sliders (Spacing, Link length, Pull to centre) before Advanced is opened", () => {
    render(<Controls />);

    const sliders = screen.getAllByRole("slider");
    expect(sliders).toHaveLength(3);
    expect(screen.getByRole("slider", { name: "Spacing" })).toBeTruthy();
    expect(screen.getByRole("slider", { name: "Link length" })).toBeTruthy();
    expect(screen.getByRole("slider", { name: "Pull to centre" })).toBeTruthy();

    expect(screen.getByRole("button", { name: /Advanced/i })).toBeTruthy();
    expect(screen.queryByText("Motion")).toBeNull();
    expect(screen.queryByText("Force guides")).toBeNull();
    expect(screen.queryByText("Forces")).toBeNull();
  });

  it("reveals the remaining controls and sinkNames labels when Advanced is opened", () => {
    const restoreHost = setHost({ ...browserHost, preferredLayout: "thin" });
    try {
      render(<Controls />);

      fireEvent.click(screen.getByRole("button", { name: /Advanced/i }));

      expect(screen.getByText("Motion")).toBeTruthy();
      expect(screen.getByText("Force guides")).toBeTruthy();
      expect(screen.getByText("Presets")).toBeTruthy();
      expect(screen.getByText("Forces")).toBeTruthy();
      expect(screen.getByRole("button", { name: "Topic magnets" })).toBeTruthy();
    } finally {
      restoreHost();
    }
  });
});
