// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { CheckCircle2 } from "lucide-react";
import { afterEach, describe, expect, it } from "vitest";

import { StatusChip } from "./status-chip";

afterEach(cleanup);

describe("StatusChip", () => {
  it.each([
    ["success", "border-emerald-500/30", "bg-emerald-500/10", "text-emerald-200"],
    ["warning", "border-signal/30", "bg-signal/10", "text-signal"],
    ["error", "border-rose-500/30", "bg-rose-500/10", "text-rose-200"],
    ["pending", "border-border", "bg-card/60", "text-muted-foreground"],
    ["info", "border-primary/30", "bg-primary/10", "text-foreground"],
    ["neutral", "border-border", "bg-card/60", "text-muted-foreground"],
  ] as const)("renders the %s tone with its palette classes", (tone, border, bg, text) => {
    render(<StatusChip tone={tone} label="Status" />);
    const chip = screen.getByText("Status");
    expect(chip.className).toContain(border);
    expect(chip.className).toContain(bg);
    expect(chip.className).toContain(text);
  });

  it("renders the provided icon when not spinning", () => {
    const { container } = render(<StatusChip tone="success" icon={CheckCircle2} label="Completed" />);
    const svg = container.querySelector("svg");
    expect(svg).toBeTruthy();
    expect(svg?.classList.contains("animate-spin")).toBe(false);
  });

  it("renders a spinning Loader2 in place of the icon when spinning is set", () => {
    const { container } = render(
      <StatusChip tone="info" icon={CheckCircle2} spinning label="Running" />,
    );
    const svg = container.querySelector("svg");
    expect(svg).toBeTruthy();
    expect(svg?.classList.contains("animate-spin")).toBe(true);
    expect(svg?.classList.contains("lucide-loader-circle")).toBe(true);
  });

  it("merges a caller className with the tone's base classes via tailwind-merge", () => {
    render(<StatusChip tone="warning" label="Custom" className="rounded-full bg-transparent" />);
    const chip = screen.getByText("Custom");
    expect(chip.className).toContain("rounded-full");
    expect(chip.className).toContain("bg-transparent");
    expect(chip.className).not.toContain("bg-signal/10");
  });
});
