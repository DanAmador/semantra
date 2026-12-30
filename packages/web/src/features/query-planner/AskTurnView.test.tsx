// @vitest-environment jsdom
import type { Plan } from "@semantra/core/api";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const claimFrameRequest = vi.fn();
vi.mock("@/features/scene/camera/resultFraming", () => ({
  claimFrameRequest: (...args: unknown[]) => claimFrameRequest(...args),
}));

import { AskTurnView } from "./AskTurnView";
import type { RankedAnswer } from "./compileRank";

const plan: Plan = { label: "Top theorems", explanation: "", steps: [], unresolved: [], warnings: [], suggestions: [] };
const each = "results rest on it";
const ranked: RankedAnswer = {
  measure: "how many results rest on it",
  about: [],
  rows: [
    { id: "csb", label: "Cantor–Bernstein", value: 35559, each },
    { id: "sq", label: "Squeeze theorem", value: 30505, each },
  ],
  chains: [
    {
      stops: [
        { id: "csb", label: "Cantor–Bernstein" },
        { id: "f", label: "Fourier theorem" },
        { id: "sq", label: "Squeeze theorem" },
      ],
      links: [
        { source: "f", target: "csb", relation: "rests on" },
        { source: "f", target: "sq", relation: "rests on" },
      ],
    },
  ],
  apart: [{ id: "w", label: "Wilson's theorem" }],
  followUps: ["What does Fourier theorem rest on?"],
};

describe("a ranking in an answer", () => {
  const onAsk = vi.fn();
  const onUncover = vi.fn();
  const show = (shown: RankedAnswer = ranked) =>
    render(
      <AskTurnView
        turn={{
          id: "t",
          prompt: "q",
          phase: "done",
          status: "",
          plan,
          did: [],
          problems: [],
          ranked: shown,
          answer: { status: "none" },
          covered: { count: 2, queryIds: ["h"] },
          lightIds: [],
          about: [],
          followUps: ranked.followUps,
        }}
        lit
        newest
        onAsk={onAsk}
        onLight={() => {}}
        onUncover={onUncover}
        onSignedIn={() => {}}
      />
    );
  afterEach(() => {
    cleanup();
    claimFrameRequest.mockClear();
    onAsk.mockClear();
  });

  it("lists each node with its number, and says what the number counts", () => {
    show();
    const rows = [...screen.getByTestId("plan-ranking").querySelectorAll("ol > li")].map((row) => row.textContent);
    expect(rows).toEqual(["1Cantor–Bernstein35,559 results rest on it", "2Squeeze theorem30,505 results rest on it"]);
    expect(screen.getByText("Ordered by how many results rest on it.")).toBeTruthy();
    expect(screen.getByText("No short chain found to: Wilson's theorem")).toBeTruthy();
  });

  it("shows the chain as names to click, in order, each arrow the way its link runs", () => {
    show();
    const chain = screen.getByTestId("plan-chain");
    expect(chain.textContent).toBe("Cantor–Bernstein ← rests on Fourier theorem rests on → Squeeze theorem");
    const names = [...chain.querySelectorAll("button")];
    names.forEach((name) => fireEvent.click(name));
    expect(claimFrameRequest.mock.calls).toEqual([[["csb"]], [["f"]], [["sq"]]]);
  });

  it("names the notes about both ends of a path, first", () => {
    show({ ...ranked, rows: [], chains: [], apart: [], both: [{ id: "f", label: "Fourier theorem" }] });
    expect(screen.getByTestId("about-both").textContent).toBe("About both: Fourier theorem");
    fireEvent.click(screen.getByRole("button", { name: "Fourier theorem" }));
    expect(claimFrameRequest.mock.calls).toEqual([[["f"]]]);
  });

  it("says an earlier step hides some of them, and offers to show them", () => {
    show();
    expect(screen.getByText(/2 of these nodes are hidden by an earlier step/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Show them" }));
    expect(onUncover).toHaveBeenCalledTimes(1);
  });

  it("asks a follow-up at a click", () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: "What does Fourier theorem rest on?" }));
    expect(onAsk).toHaveBeenCalledWith("What does Fourier theorem rest on?");
  });
});
