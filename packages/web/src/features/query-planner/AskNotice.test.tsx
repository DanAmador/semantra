// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const authedFetch = vi.fn<(path: string, init?: RequestInit) => Promise<unknown>>();
vi.mock("@/shared/api/authedFetch", () => ({ authedFetch: (path: string, init?: RequestInit) => authedFetch(path, init) }));

import { requestAnswer } from "./answerClient";
import { askGateOf } from "./askGate";
import { AskGateNotice, AskSendingNotice } from "./AskNotice";
import { PlannerError } from "./planClient";

import { setAccessTokenProvider } from "@/shared/api/apiClient";
import { ServerError } from "@/shared/api/serverError";

beforeEach(() => {
  authedFetch.mockReset();
});
afterEach(() => {
  cleanup();
  setAccessTokenProvider(null);
});

it("past the limit, one press records the wish for Pro", async () => {
  authedFetch.mockImplementation(async (path) => ({ limit: 20, used: 20, wantsPro: path === "/query/pro-interest" }));
  render(<AskGateNotice gate="limit" />, { wrapper: MemoryRouter });
  fireEvent.click(await screen.findByRole("button", { name: /I want Pro/ }));
  expect(await screen.findByText(/You will get one email when Pro opens/)).toBeTruthy();
  expect(authedFetch).toHaveBeenCalledWith("/query/pro-interest", expect.objectContaining({ method: "POST" }));
});

it("says so when the press did not go through", async () => {
  authedFetch.mockImplementation(async () => {
    throw new Error("down");
  });
  render(<AskGateNotice gate="limit" />, { wrapper: MemoryRouter });
  fireEvent.click(screen.getByRole("button", { name: /I want Pro/ }));
  expect(await screen.findByText(/That did not go through/)).toBeTruthy();
});

it("signed out, it links to sign-in", () => {
  render(<AskGateNotice gate="sign-in" />, { wrapper: MemoryRouter });
  expect(screen.getByRole("link", { name: "Sign in to ask" }).getAttribute("href")).toBe("/login");
});

it("says what is sent before it is, and what is left", async () => {
  authedFetch.mockResolvedValue({ limit: 20, used: 3, wantsPro: false });
  render(<AskSendingNotice />, { wrapper: MemoryRouter });
  expect(await screen.findByText(/passages from up to 12 notes to Google.*17 of 20 free questions left/)).toBeTruthy();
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
