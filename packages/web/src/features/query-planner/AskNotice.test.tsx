// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const authedFetch = vi.fn<(path: string, init?: RequestInit) => Promise<unknown>>();
vi.mock("@/shared/api/authedFetch", () => ({ authedFetch: (path: string, init?: RequestInit) => authedFetch(path, init) }));

let session: { user: { id: string } } | null = null;
vi.mock("@/shared/auth/AuthProvider", () => ({ useAuth: () => ({ session }) }));

import { requestAnswer } from "./answerClient";
import { askGateOf } from "./askGate";
import { AskGateNotice, AskSendingNotice } from "./AskNotice";
import { shareInWords, startsAgain } from "./askUse";
import { PlannerError } from "./planClient";

import { setAccessTokenProvider } from "@/shared/api/apiClient";
import { ServerError } from "@/shared/api/serverError";

beforeEach(() => {
  session = null;
  authedFetch.mockReset();
});
afterEach(() => {
  cleanup();
  setAccessTokenProvider(null);
});

it("past the limit, one press records the wish for Pro", async () => {
  authedFetch.mockImplementation(async (path) => ({ share: 1, wantsPro: path === "/query/pro-interest" }));
  render(<AskGateNotice gate="limit" />);
  fireEvent.click(await screen.findByRole("button", { name: /I want Pro/ }));
  expect(await screen.findByText(/You will get one email when Pro opens/)).toBeTruthy();
  expect(authedFetch).toHaveBeenCalledWith("/query/pro-interest", expect.objectContaining({ method: "POST" }));
});

it("says so when the press did not go through", async () => {
  authedFetch.mockImplementation(async () => {
    throw new Error("down");
  });
  render(<AskGateNotice gate="limit" />);
  fireEvent.click(screen.getByRole("button", { name: /I want Pro/ }));
  expect(await screen.findByText(/That did not go through/)).toBeTruthy();
});

it("signs in in a tab of its own, and says so here once someone did", () => {
  const onSignedIn = vi.fn();
  const { rerender } = render(<AskGateNotice gate="sign-in" onSignedIn={onSignedIn} />);
  const link = screen.getByRole("link", { name: "Sign in to ask" });
  expect(link.getAttribute("target")).toBe("_blank");
  expect(new URL(link.getAttribute("href")!).pathname).toBe("/login");
  expect(onSignedIn).not.toHaveBeenCalled();
  session = { user: { id: "u1" } };
  rerender(<AskGateNotice gate="sign-in" onSignedIn={onSignedIn} />);
  rerender(<AskGateNotice gate="sign-in" onSignedIn={onSignedIn} />);
  expect(onSignedIn).toHaveBeenCalledTimes(1);
});

it("already signed in, it offers to ask again and does not by itself", () => {
  session = { user: { id: "u1" } };
  const onSignedIn = vi.fn();
  render(<AskGateNotice gate="sign-in" onSignedIn={onSignedIn} />);
  expect(onSignedIn).not.toHaveBeenCalled();
  expect(screen.queryByRole("link")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Ask again" }));
  expect(onSignedIn).toHaveBeenCalledTimes(1);
});

it("says what is sent before it is, and roughly how much of the month is used, with no count", async () => {
  authedFetch.mockResolvedValue({ share: 0.34, wantsPro: false });
  const { container } = render(<AskSendingNotice />);
  expect(await screen.findByText("About a third of this month used")).toBeTruthy();
  expect(screen.getByRole("meter").getAttribute("aria-valuetext")).toBe("About a third of this month used");
  expect(container.textContent).toMatch(/passages from up to 12 notes to Google/);
  expect(container.textContent).not.toMatch(/questions left|34/);
});

it("puts every share in words, never emptier or fuller than it is", () => {
  expect(shareInWords(0)).toMatch(/^Nothing/);
  expect(shareInWords(0.001)).toMatch(/^A little/);
  expect(shareInWords(0.5)).toMatch(/half/);
  expect(shareInWords(0.99999)).toMatch(/^All/);
  expect(shareInWords(0.95)).toMatch(/^Almost all/);
  expect(shareInWords(1)).toMatch(/^All/);
  expect(startsAgain(new Date("2026-12-31T23:30:00Z"))).toBe("January 1");
});

it("reads the gate from the server's code", () => {
  const failed = (code: string) => new PlannerError("m", { cause: new ServerError("m", code) });
  expect(askGateOf(failed("ASK_LIMIT_REACHED"))).toBe("limit");
  expect(askGateOf(failed("SESSION_EXPIRED"))).toBe("sign-in");
  expect(askGateOf(failed("PLANNER_BUSY"))).toBeUndefined();
});

it("sends the Account's token with a question", async () => {
  setAccessTokenProvider(async () => "tok");
  authedFetch.mockResolvedValue({ text: "t", cited: [] });
  await requestAnswer({ question: "q", nodes: [{ id: "n", label: "n", kind: "k" }], links: [] });
  expect(authedFetch.mock.calls[0]![1]!.headers).toEqual({ Authorization: "Bearer tok" });
});
