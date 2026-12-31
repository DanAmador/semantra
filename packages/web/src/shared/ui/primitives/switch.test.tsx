// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { Switch } from "./switch";

import { PHONE_TAP_44 } from "@/shared/lib/phoneHitArea";

afterEach(cleanup);

describe("Switch", () => {
  it("carries a 44px phone tap area while keeping its desktop drawn size", () => {
    const onCheckedChange = vi.fn();
    render(<Switch aria-label="3D" checked={false} onCheckedChange={onCheckedChange} />);
    const toggle = screen.getByRole("switch", { name: "3D" });

    expect(toggle.className).toContain("h-5 w-9");
    for (const token of PHONE_TAP_44.split(" ")) {
      expect(toggle.className).toContain(token);
    }

    fireEvent.click(toggle);
    expect(onCheckedChange).toHaveBeenCalledWith(true);
  });
});
